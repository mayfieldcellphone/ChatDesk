import express, { Router, type Response } from 'express';
import {
  get, insertMessage, newId, normalizePhone, now, run,
  type Business, type Call, type Contact, type Conversation, type Message,
} from './db';
import { publish } from './events';
import { formatDuration, loadCall, publishUpdated, refreshCallMessage } from './calls';
import { isOpen } from './hours';
import { onInboundMessage, pushMessage } from './inbound';
import { emailTeam } from './notify';
import { phoneConversation } from './phone';
import { replyChannels, sendToCustomer } from './outbound';
import { publicUrl, twiml, verifyTwilio } from './twilio';
import { transcribeVoicemail, transcriptionConfigured } from './transcribe';
import { receptionistAvailable, relayTwiml, transferNumber } from './receptionist';
import { tagConversation } from './assistant';
import { pushToBusiness } from './push';

// Twilio Voice webhooks. Point the number's "A call comes in" at /api/voice/incoming and
// "Call status changes" at /api/voice/status. The other URLs are handed to Twilio in the TwiML below.
export const voiceRouter = Router();
voiceRouter.use(express.urlencoded({ extended: false }), verifyTwilio);

const MISSED_TEXT_REPEAT_MS = 60 * 60 * 1000;
const TRANSFER_RING_SECONDS = 20;
const VOICEMAIL_GRACE_MS = Number(process.env.VOICEMAIL_GRACE_MS) || 30_000;
const sendTwiml = (res: Response, xml: string) => res.type('text/xml').send(xml);

/** The voicemail greeting and recording. `lead` is said first, e.g. after a transfer nobody answered. */
function voicemailTwiml(business: Business, lead = '') {
  const greeting = `${lead} ${business.voicemail_greeting}`.trim();
  const base = publicUrl();
  // With an OpenAI key, ChatBird transcribes the recording itself (see /recording), so Twilio's
  // weaker (and separately billed) transcription is skipped.
  if (transcriptionConfigured()) {
    return twiml`<Say>${greeting}</Say><Record maxLength="120" timeout="5" playBeep="true" trim="trim-silence" action="${base}/api/voice/voicemail-done" recordingStatusCallback="${base}/api/voice/recording"/><Say>We didn't get a message. Goodbye.</Say>`;
  }
  return twiml`<Say>${greeting}</Say><Record maxLength="120" timeout="5" playBeep="true" trim="trim-silence" action="${base}/api/voice/voicemail-done" recordingStatusCallback="${base}/api/voice/recording" transcribe="true" transcribeCallback="${base}/api/voice/transcription"/><Say>We didn't get a message. Goodbye.</Say>`;
}

/** Transcribes a voicemail with OpenAI and puts the text on its message; the audio stays either way. */
async function transcribeInto(message: Message, business: Business) {
  let body: string;
  try {
    const text = await transcribeVoicemail(message.recording_sid!, business.name);
    body = text || '(no words detected, press play to listen)';
  } catch (err) {
    console.error('Voicemail transcription failed:', (err as Error).message);
    body = '(transcript unavailable)';
  }
  run('UPDATE messages SET body = ? WHERE id = ?', body.slice(0, 2000), message.id);
  publishUpdated(business.id, message.conversation_id, message.id);
}

voiceRouter.post('/incoming', (req, res) => {
  const params = req.body as Record<string, string>;
  const to = normalizePhone(params.To);
  const business = to ? get<Business>('SELECT * FROM businesses WHERE sms_number = ?', to) : undefined;
  if (!business || !params.CallSid) return sendTwiml(res, twiml`<Say>Sorry, this number isn't set up yet. Goodbye.</Say><Hangup/>`);

  const from = normalizePhone(params.From);
  if (!loadCall(params.CallSid)) {
    const conversation = phoneConversation(business, from);
    // A ringing call isn't unread yet: if someone answers it's only logged. It becomes unread (and
    // alerts) only if it turns into a missed call or a voicemail (see /status and /recording).
    const firstContact = !get('SELECT 1 FROM messages WHERE conversation_id = ? LIMIT 1', conversation.id);
    const message = insertMessage(conversation, 'in', 'sms', 'Incoming call…', { kind: 'call', quiet: true });
    if (firstContact) run("UPDATE conversations SET status = 'closed' WHERE id = ?", conversation.id);
    run(
      "INSERT INTO calls (id, business_id, conversation_id, call_sid, status, message_id, created_at, forwarded_from) VALUES (?, ?, ?, ?, 'ringing', ?, ?, ?)",
      newId(), business.id, conversation.id, params.CallSid, message.id, now(), normalizePhone(params.ForwardedFrom) ?? null,
    );
    publish(`biz:${business.id}`, { type: 'message', conversationId: conversation.id, message: { ...message, author_name: null }, quiet: true });
  }

  // The AI receptionist answers every call, or outside opening hours (see Settings → AI receptionist).
  const ai = receptionistAvailable(business, from);
  const mode = business.receptionist_mode;
  if (ai && (mode === 'always' || ((mode === 'after_hours' || mode === 'no_answer') && !isOpen(business)))) {
    return sendTwiml(res, relayTwiml(business, params.CallSid));
  }

  // Ring the shop first during opening hours; the caller hears ringing until someone answers.
  if (business.forward_number && business.forward_number !== from && isOpen(business)) {
    // Australian networks often show ChatBird's own number on the mobile instead of the caller's,
    // so say who it is: a notification as it rings, and (optionally) a short announcement on answering.
    announceCaller(business, from, params.CallSid).catch((err) => console.error('Caller notification failed:', err.message));
    return sendTwiml(
      res,
      business.call_whisper
        ? twiml`<Dial timeout="${business.ring_seconds}" answerOnBridge="true" action="${publicUrl()}/api/voice/dial-status"><Number url="${publicUrl()}/api/voice/whisper">${business.forward_number}</Number></Dial>`
        : twiml`<Dial timeout="${business.ring_seconds}" answerOnBridge="true" action="${publicUrl()}/api/voice/dial-status"><Number>${business.forward_number}</Number></Dial>`,
    );
  }
  sendTwiml(res, ai && mode === 'no_answer' ? relayTwiml(business, params.CallSid) : voicemailTwiml(business));
});

/** Who's calling, as the team knows them: the saved name if there is one, and the number. */
function callerLabel(business: Business, from: string | null) {
  if (!from) return { name: null, number: 'a private number', hidden: false };
  // Calls forwarded from the shop landline sometimes arrive with the landline's number instead of the caller's.
  const own = [business.sms_number, business.forward_number, normalizePhone(business.widget_call_number)].filter(Boolean);
  if (own.includes(from)) return { name: null, number: from, hidden: true };
  const contact = get<Contact>('SELECT * FROM contacts WHERE business_id = ? AND phone = ?', business.id, from);
  const name = contact && !/^\+?[\d\s()-]+$/.test(contact.name) ? contact.name : null;
  return { name, number: from, hidden: false };
}

const spokenNumber = (e164: string) => e164.replace(/^\+61/, '0').replace(/\D/g, '').split('').join(' ');

async function announceCaller(business: Business, from: string | null, callSid: string) {
  const who = callerLabel(business, from);
  const call = loadCall(callSid);
  const local = who.number.replace(/^\+61(\d)(\d{2,3})(\d{3})(\d{3})$/, '0$1$2 $3 $4');
  await pushToBusiness(business.id, {
    title: `📞 ${who.name ?? local} is calling`,
    body: who.hidden ? 'Your landline forwarding hid the caller’s number.' : `${who.name ? `${local} · ` : ''}Tap to see the conversation.`,
    url: call ? `/?business=${business.id}&conversation=${call.conversation_id}` : `/?business=${business.id}`,
    tag: `call-${callSid}`,
  });
}

// Played only to the owner when they answer, before the caller is connected.
voiceRouter.post('/whisper', (req, res) => {
  const params = req.body as Record<string, string>;
  const call = loadCall(params.ParentCallSid || params.CallSid);
  const business = call && get<Business>('SELECT * FROM businesses WHERE id = ?', call.business_id);
  if (!call || !business) return sendTwiml(res, twiml``);
  const from = get<{ phone: string | null }>('SELECT k.phone FROM conversations v JOIN contacts k ON k.id = v.contact_id WHERE v.id = ?', call.conversation_id)?.phone ?? null;
  const who = callerLabel(business, from);
  const what = who.hidden || !from ? 'a caller whose number is hidden' : `${who.name ? `${who.name}, ` : ''}${spokenNumber(who.number)}`;
  sendTwiml(res, twiml`<Say language="en-AU">ChatBird call from ${what}.</Say>`);
});

voiceRouter.post('/dial-status', (req, res) => {
  const params = req.body as Record<string, string>;
  const call = loadCall(params.CallSid);
  const business = call && get<Business>('SELECT * FROM businesses WHERE id = ?', call.business_id);
  if (!call || !business) return sendTwiml(res, twiml`<Hangup/>`);

  if (params.DialCallStatus === 'completed') {
    call.status = 'answered';
    call.duration = Number(params.DialCallDuration) || null;
    run("UPDATE calls SET status = 'answered', duration = ? WHERE id = ?", call.duration, call.id);
    refreshCallMessage(call);
    return sendTwiml(res, twiml`<Hangup/>`);
  }
  // Nobody picked up (or the line was busy): the AI receptionist if it's on for that, else voicemail.
  const from = get<{ phone: string | null }>('SELECT k.phone FROM conversations v JOIN contacts k ON k.id = v.contact_id WHERE v.id = ?', call.conversation_id)?.phone ?? null;
  const ai = business.receptionist_mode === 'no_answer' && receptionistAvailable(business, from);
  sendTwiml(res, ai ? relayTwiml(business, call.call_sid) : voicemailTwiml(business));
});

// The AI receptionist's session ended (receptionist.ts sends HandoffData): put the caller through,
// take a voicemail, or hang up. No HandoffData means the session failed, so fall back to voicemail.
voiceRouter.post('/relay-done', (req, res) => {
  const params = req.body as Record<string, string>;
  const call = loadCall(params.CallSid);
  const business = call && get<Business>('SELECT * FROM businesses WHERE id = ?', call.business_id);
  if (!call || !business) return sendTwiml(res, twiml`<Hangup/>`);
  let handoff: { action?: string; to?: string } = {};
  try {
    handoff = JSON.parse(params.HandoffData || '{}');
  } catch { /* treat as a failed session */ }
  if (handoff.action === 'hangup') return sendTwiml(res, twiml`<Hangup/>`);
  const to = normalizePhone(handoff.to);
  // Only ever the numbers set in Settings, never one taken from the conversation.
  const allowed = [transferNumber(business), business.receptionist_urgent_number].filter(Boolean);
  if (handoff.action === 'transfer' && to && allowed.includes(to)) {
    return sendTwiml(
      res,
      twiml`<Dial timeout="${TRANSFER_RING_SECONDS}" answerOnBridge="true" callerId="${business.sms_number ?? ''}" action="${publicUrl()}/api/voice/transfer-done"><Number>${to}</Number></Dial>`,
    );
  }
  // No handoff and the call already over means the caller hung up: normal, nothing to log.
  if (!handoff.action && params.CallStatus !== 'completed') {
    console.error(`Receptionist session for ${business.name} ended without a handoff (${params.ErrorCode || 'no error code'}); taking a voicemail`);
  }
  sendTwiml(res, voicemailTwiml(business));
});

voiceRouter.post('/transfer-done', (req, res) => {
  const params = req.body as Record<string, string>;
  const call = loadCall(params.CallSid);
  const business = call && get<Business>('SELECT * FROM businesses WHERE id = ?', call.business_id);
  if (!call || !business || params.DialCallStatus === 'completed') return sendTwiml(res, twiml`<Hangup/>`);
  // Nobody picked up the transfer: a call-back request (with an alert), then a voicemail for their message.
  const conversation = get<Conversation>('SELECT * FROM conversations WHERE id = ?', call.conversation_id);
  if (conversation) {
    const contact = get<Contact>('SELECT * FROM contacts WHERE id = ?', conversation.contact_id);
    const body = ['Call back request (AI receptionist)', contact?.phone ? `Call back on: ${contact.phone}` : '', 'Message: They asked to speak to someone, but the transfer wasn’t answered.'].filter(Boolean).join('\n');
    const message = insertMessage(conversation, 'in', 'sms', body, { kind: 'callback' });
    onInboundMessage(business, conversation, message, { awayMessage: false });
    tagConversation(business.id, conversation.id, { name: 'Needs reply', color: '#dc2626' });
  }
  sendTwiml(res, voicemailTwiml(business, 'Sorry, nobody could pick up just now. Leave a message and we’ll call you back.'));
});

voiceRouter.post('/voicemail-done', (_req, res) => {
  sendTwiml(res, twiml`<Say>Thanks for your message. Goodbye.</Say><Hangup/>`);
});

voiceRouter.post('/recording', (req, res) => {
  const params = req.body as Record<string, string>;
  res.sendStatus(204);
  if (params.RecordingStatus !== 'completed' || !params.RecordingSid) return;
  const call = loadCall(params.CallSid);
  if (!call || get('SELECT id FROM messages WHERE recording_sid = ?', params.RecordingSid)) return;

  const business = get<Business>('SELECT * FROM businesses WHERE id = ?', call.business_id)!;
  const conversation = get<Conversation>('SELECT * FROM conversations WHERE id = ?', call.conversation_id)!;
  const duration = Number(params.RecordingDuration) || 0;
  const message = insertMessage(conversation, 'in', 'sms', `Voicemail (${formatDuration(duration)}). Transcript on its way…`, {
    kind: 'voicemail',
    recordingSid: params.RecordingSid,
    duration,
  });

  call.status = 'missed';
  call.has_voicemail = 1;
  run("UPDATE calls SET status = 'missed', has_voicemail = 1 WHERE id = ?", call.id);
  refreshCallMessage(call);
  onInboundMessage(business, conversation, message, { awayMessage: false });
  if (transcriptionConfigured()) transcribeInto(message, business).catch((err) => console.error('Voicemail transcription failed:', err));
});

voiceRouter.post('/transcription', (req, res) => {
  const params = req.body as Record<string, string>;
  res.sendStatus(204);
  const message = params.RecordingSid
    ? get<Message & { business_id: string }>(
        'SELECT m.*, c.business_id FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.recording_sid = ?',
        params.RecordingSid,
      )
    : undefined;
  // ChatBird's own transcript (OpenAI) wins over Twilio's, e.g. for a call that began before the key was added.
  if (!message || transcriptionConfigured()) return;

  const text = (params.TranscriptionText || '').trim();
  const body = params.TranscriptionStatus === 'completed' && text ? text : 'Voicemail (no transcript available, press play to listen)';
  run('UPDATE messages SET body = ? WHERE id = ?', body.slice(0, 2000), message.id);
  publishUpdated(message.business_id, message.conversation_id, message.id);
});

// The number's "Call status changes" webhook: fires when the call ends, however it ended.
voiceRouter.post('/status', (req, res) => {
  const params = req.body as Record<string, string>;
  res.sendStatus(204);
  if (!['completed', 'busy', 'no-answer', 'failed', 'canceled'].includes(params.CallStatus)) return;
  const call = loadCall(params.CallSid);
  if (!call || call.ended) return;
  run('UPDATE calls SET ended = 1 WHERE id = ?', call.id);
  if (call.status === 'answered') return;

  // Still 'ringing' means they hung up before voicemail; 'missed' means the voicemail already arrived.
  if (call.status === 'ringing') {
    call.status = 'missed';
    run("UPDATE calls SET status = 'missed' WHERE id = ?", call.id);
    refreshCallMessage(call);
    // Now it needs attention: unread, back in Open, and a chime in the open inbox.
    run("UPDATE conversations SET unread_count = unread_count + 1, status = 'open' WHERE id = ?", call.conversation_id);
    const missed = call.message_id && get<Message>('SELECT * FROM messages WHERE id = ?', call.message_id);
    if (missed) publish(`biz:${call.business_id}`, { type: 'message', conversationId: call.conversation_id, message: { ...missed, author_name: null } });
  }

  const business = get<Business>('SELECT * FROM businesses WHERE id = ?', call.business_id)!;
  const conversation = get<Conversation & { last_missed_text_at: string | null }>('SELECT * FROM conversations WHERE id = ?', call.conversation_id)!;
  sendMissedCallText(business, conversation).catch((err) => console.error('Missed-call text failed:', err));
  // A voicemail sends its own alert. Twilio usually delivers the recording a few seconds after the
  // call ends, so wait before deciding the caller hung up without leaving one.
  if (!call.has_voicemail && call.message_id) {
    setTimeout(() => {
      const latest = get<Call>('SELECT * FROM calls WHERE id = ?', call.id);
      const message = latest?.message_id && get<Message>('SELECT * FROM messages WHERE id = ?', latest.message_id);
      if (!latest || latest.has_voicemail || !message) return;
      emailTeam(business, conversation, message).catch((err) => console.error('Email alert failed:', err));
      pushMessage(business, conversation, message).catch((err) => console.error('Push failed:', err));
    }, VOICEMAIL_GRACE_MS).unref();
  }
});

/** Texts the caller back after a missed call (Birdeye-style), at most once an hour per conversation. */
async function sendMissedCallText(business: Business, conversation: Conversation & { last_missed_text_at: string | null }) {
  if (!business.missed_call_text_enabled) return;
  if (conversation.last_missed_text_at && Date.now() - Date.parse(conversation.last_missed_text_at) < MISSED_TEXT_REPEAT_MS) return;
  const contact = get<Contact>('SELECT * FROM contacts WHERE id = ?', conversation.contact_id)!;
  if (contact.opted_out_at || !replyChannels(business, conversation, contact).includes('sms')) return;

  run('UPDATE conversations SET last_missed_text_at = ? WHERE id = ?', now(), conversation.id);
  await sendToCustomer(business, conversation, 'sms', business.missed_call_text, { automated: true });
}
