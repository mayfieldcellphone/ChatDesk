import { all, now, run, type Business } from './db';
import { isOpen, localTime } from './hours';
import { pushToBusiness } from './push';

/**
 * Reminds the team about customers still waiting for a reply: once per waiting message, after it has
 * waited WAIT_MS, and only while the shop is open (8am–8pm when office hours are off). Short
 * "ok"/"thanks" messages don't count: they rarely need an answer.
 */
const WAIT_MS = Number(process.env.NUDGE_WAIT_MS) || 2 * 60 * 60 * 1000;
const CHECK_EVERY_MS = Number(process.env.NUDGE_CHECK_MS) || 10 * 60 * 1000;
const MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;
const ACK = /^(ok(ay)?|k|thanks?|thank you|thanks heaps|ty|cheers|ta|great|perfect|awesome|sounds good|no worries|all good|will do|see you( then| soon)?|yes|yep|no|nope|👍|🙏|😊|🙂)[\s.!👍🙏😊🙂]*$/iu;

interface Waiting {
  id: string;
  name: string;
  body: string;
  at: string;
}

function awake(business: Business) {
  if (business.hours_enabled) return isOpen(business);
  const hour = Number(localTime(business.timezone).time.slice(0, 2));
  return hour >= 8 && hour < 20;
}

export function checkWaiting() {
  const cutoff = new Date(Date.now() - WAIT_MS).toISOString();
  const oldest = new Date(Date.now() - MAX_AGE_MS).toISOString();
  for (const business of all<Business>('SELECT * FROM businesses')) {
    if (!awake(business)) continue;
    // Open conversations whose newest message is a customer's text, waiting long enough and not yet nudged.
    const rows = all<Waiting>(
      `SELECT c.id, k.name, m.body, m.created_at AS at FROM conversations c
         JOIN contacts k ON k.id = c.contact_id
         JOIN messages m ON m.id = (SELECT id FROM messages WHERE conversation_id = c.id ORDER BY created_at DESC, rowid DESC LIMIT 1)
        WHERE c.business_id = ? AND c.status = 'open' AND m.direction = 'in' AND m.kind = 'text'
          AND m.created_at <= ? AND m.created_at >= ? AND (c.waiting_nudged_at IS NULL OR c.waiting_nudged_at < m.created_at)
        ORDER BY m.created_at`,
      business.id, cutoff, oldest,
    ).filter((r) => !ACK.test(r.body.trim()));
    if (!rows.length) continue;
    for (const r of rows) run('UPDATE conversations SET waiting_nudged_at = ? WHERE id = ?', now(), r.id);
    const first = rows[0];
    const hours = Math.max(2, Math.floor((Date.now() - Date.parse(first.at)) / 3_600_000));
    pushToBusiness(business.id, {
      title: rows.length === 1 ? `⏳ ${first.name} has waited ${hours}+ hours for a reply` : `⏳ ${rows.length} customers are waiting for a reply`,
      body: rows.length === 1 ? first.body.slice(0, 200) : rows.slice(0, 4).map((r) => r.name).join(', '),
      url: `/?business=${business.id}&conversation=${first.id}`,
      tag: `waiting-${business.id}`,
    }).catch((err) => console.error('Waiting reminder failed:', err));
  }
}

export function startWaitingReminders() {
  setInterval(() => {
    try {
      checkWaiting();
    } catch (err) {
      console.error('Waiting reminder check failed:', err);
    }
  }, CHECK_EVERY_MS).unref();
}
