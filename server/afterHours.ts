import { Router } from 'express';
import { requireAuth } from './auth';
import { get, insertMessage, run, type Business, type Conversation } from './db';
import { hoursSummary, isOpen } from './hours';
import { onInboundMessage } from './inbound';
import { tagConversation } from './assistant';

/**
 * After-hours appointments: outside opening hours, chat, texts and the AI receptionist offer repairs
 * strictly by appointment. They collect the customer's details for a call-back, never promise a time or
 * a price, and never invite a walk-in. The owner confirms by calling back. The greeting and the
 * confirmation are sent word for word (not written by the AI), so the promises stay exactly as set.
 */

export const AFTER_HOURS_TAG = { name: 'after-hours-appointment', color: '#7c3aed' };

export const DEFAULT_GREETING =
  "Thanks for contacting {business}. We're closed right now ({hours}). After-hours repairs are available strictly by appointment. Would you like to leave your details for a callback to arrange one?";
export const DEFAULT_CONFIRMATION =
  "Thanks {name}. We'll call you on {number} to confirm an appointment time and price. Please don't come to the shop until your appointment is confirmed.";

/** On, office hours set, and the shop closed right now. */
export const afterHoursActive = (b: Business, at = new Date()) => Boolean(b.after_hours_appointments) && Boolean(b.hours_enabled) && !isOpen(b, at);

const FULL_DAY: Record<string, string> = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };

/** Opening hours as written ("Mon–Fri 9am–5pm…") or as spoken ("Monday to Friday 9am to 5pm…"). */
export function hoursText(b: Business, spoken = false) {
  const h = hoursSummary(b);
  return spoken ? h.replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/g, (d) => FULL_DAY[d]).replace(/–/g, ' to ') : h;
}

export function afterHoursGreeting(b: Business, spoken = false) {
  return (b.after_hours_greeting || DEFAULT_GREETING).replace(/\{business\}/gi, b.name).replace(/\{hours\}/gi, hoursText(b, spoken)).replace(/\s*\(\)/g, '');
}

/** +61412345678 → 0412 345 678 (how numbers are written in Australia). */
export const localNumber = (n: string) => (n.startsWith('+614') ? `0${n.slice(3, 6)} ${n.slice(6, 9)} ${n.slice(9)}` : n.startsWith('+61') ? `0${n.slice(3)}` : n);

export function afterHoursConfirmation(b: Business, name: string, number: string) {
  return (b.after_hours_confirmation || DEFAULT_CONFIRMATION)
    .replace(/\{business\}/gi, b.name)
    .replace(/\{name\}/gi, name.split(/\s+/)[0] || 'there')
    .replace(/\{number\}/gi, number ? localNumber(number) : 'your number');
}

/** Rules added to the chat assistant's and the receptionist's instructions while the flow is active. */
export function afterHoursRules(b: Business, channel: 'chat' | 'phone') {
  const alternative = b.after_hours_alternative.trim();
  return `
AFTER HOURS, APPOINTMENT ONLY (the shop is closed now; these rules override anything else about bookings):
- After-hours repairs are strictly by appointment only. Never invite the customer to come in now or walk in after hours. Never say an appointment tonight is available or confirmed: the owner confirms by calling them back.
- The customer has been told: "${afterHoursGreeting(b, channel === 'phone')}"
- If they want a callback, collect one at a time: their name, mobile number${channel === 'phone' ? ' (the number they are calling from is fine if they say so)' : ''}, phone model, what's wrong, their suburb, and the time they'd prefer (tonight or tomorrow)${channel === 'chat' ? ', and ask if they can send a photo of the damage (optional; never wait for it)' : ''}. Then ${channel === 'phone' ? 'call after_hours_appointment' : 'choose "appointment_request" with the details'}. Don't repeat the details back first.
- If they don't want a callback: give the normal opening hours (${hoursText(b, channel === 'phone')})${alternative ? ` and offer this: ${alternative}` : ''}.
- Never give a price or a price range, even if the notes or FAQs mention one: it depends on the model and the damage, and is confirmed on the callback after seeing the model and a photo.
- Water damage: tell them to switch the phone off, not to charge it, and to bring it in as soon as possible in opening hours or at a confirmed appointment.
- If a callback was already arranged in this conversation (the confirmation was sent), don't collect the details again: answer briefly, or note any extra detail they add.
- Keep it short and friendly, one question at a time.`;
}

export interface AppointmentDetails {
  name: string;
  mobile: string;
  model: string;
  issue: string;
  suburb: string;
  preferredTime: string;
}

/** Saves the request in the conversation, tags it and alerts the team (push and email) straight away. */
export function saveAfterHoursRequest(business: Business, conversation: Conversation, d: AppointmentDetails, { via, photo }: { via: 'chat' | 'phone'; photo: boolean }) {
  const body = [
    'After-hours appointment request',
    `Name: ${d.name}`,
    `Mobile: ${d.mobile || 'not given'}`,
    `Phone: ${d.model}`,
    `Problem: ${d.issue}`,
    d.suburb && `Suburb: ${d.suburb}`,
    d.preferredTime && `Preferred time: ${d.preferredTime}`,
    via === 'phone' ? 'Via: AI receptionist (photo requested by text)' : `Photo: ${photo ? 'sent in the conversation' : 'not sent'}`,
    'Call them back to confirm a time and price.',
  ]
    .filter(Boolean)
    .join('\n');
  const message = insertMessage(conversation, 'in', 'sms', body, { kind: 'callback' });
  tagConversation(business.id, conversation.id, AFTER_HOURS_TAG);
  onInboundMessage(business, conversation, message, { awayMessage: false });
  return message;
}

/** Did the customer send a photo in this conversation in the last day? */
export const sentPhoto = (conversationId: string) =>
  Boolean(get("SELECT 1 FROM messages WHERE conversation_id = ? AND direction = 'in' AND media_id IS NOT NULL AND created_at > ?", conversationId, new Date(Date.now() - 86_400_000).toISOString()));

// ---------- Settings ----------

export const afterHoursRouter = Router();
afterHoursRouter.use(requireAuth);

const settingsOf = (b: Business) => ({
  enabled: Boolean(b.after_hours_appointments),
  greeting: b.after_hours_greeting,
  confirmation: b.after_hours_confirmation,
  alternative: b.after_hours_alternative,
  hoursEnabled: Boolean(b.hours_enabled),
  hours: hoursText(b),
  preview: afterHoursGreeting(b),
  activeNow: afterHoursActive(b),
  assistantMode: b.assistant_mode,
  receptionistMode: b.receptionist_mode,
});

afterHoursRouter.get('/', (req, res) => {
  res.json(settingsOf(get<Business>('SELECT * FROM businesses WHERE id = ?', req.session!.businessId)!));
});

afterHoursRouter.patch('/', (req, res) => {
  const b = get<Business>('SELECT * FROM businesses WHERE id = ?', req.session!.businessId)!;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const str = (v: unknown, current: string, max: number) => (v === undefined ? current : String(v ?? '').trim().slice(0, max));
  const greeting = str(body.greeting, b.after_hours_greeting, 500);
  const confirmation = str(body.confirmation, b.after_hours_confirmation, 500);
  const alternative = str(body.alternative, b.after_hours_alternative, 300);
  if (!greeting) return res.status(400).json({ error: 'The after-hours greeting needs some words' });
  if (!confirmation) return res.status(400).json({ error: 'The confirmation needs some words' });
  const enabled = body.enabled === undefined ? b.after_hours_appointments : body.enabled ? 1 : 0;
  run(
    'UPDATE businesses SET after_hours_appointments = ?, after_hours_greeting = ?, after_hours_confirmation = ?, after_hours_alternative = ? WHERE id = ?',
    enabled, greeting, confirmation, alternative, b.id,
  );
  res.json(settingsOf(get<Business>('SELECT * FROM businesses WHERE id = ?', b.id)!));
});
