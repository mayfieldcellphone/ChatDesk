/*
 * ChatBird performance report: counts and percentages only (no names, numbers or messages).
 * Read only. Run on the server, from /opt/chatdesk/deploy:
 *   docker compose exec -T app node - < report.cjs
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const file = process.env.DATABASE_FILE || '/data/chatdesk.db';
const db = new DatabaseSync(file);
const all = (sql, ...a) => db.prepare(sql).all(...a);
const one = (sql, ...a) => db.prepare(sql).get(...a);
const has = (table) => Boolean(one("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?", table));
const cols = (table) => all(`PRAGMA table_info(${table})`).map((c) => c.name);
const DAYS = Number(process.env.REPORT_DAYS) || 30;
const since = new Date(Date.now() - DAYS * 86400000).toISOString();
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '–');
const mins = (ms) => (ms < 60000 ? `${Math.round(ms / 1000)} sec` : ms < 3600000 ? `${Math.round(ms / 60000)} min` : `${(ms / 3600000).toFixed(1)} hr`);
const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const out = [];
const h = (t) => out.push('', `== ${t} ==`);
const line = (k, v) => out.push(`${k.padEnd(44)} ${v}`);

out.push(`ChatBird report · last ${DAYS} days (since ${since.slice(0, 10)}) · made ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`);
for (const b of all('SELECT * FROM businesses ORDER BY created_at')) {
  const id = b.id;
  out.push('', `######## ${b.name} (using ChatBird since ${String(b.created_at).slice(0, 10)})`);

  h('Settings');
  for (const k of ['receptionist_mode', 'assistant_mode', 'missed_call_text_enabled', 'review_auto_mode', 'booking_reminders', 'no_show_auto', 'call_whisper', 'hours_enabled', 'seo_schema_inject']) {
    if (k in b) line(k, String(b[k]));
  }

  h('Conversations');
  const convs = all('SELECT channel, COUNT(*) n FROM conversations WHERE business_id = ? AND created_at >= ? GROUP BY channel ORDER BY n DESC', id, since);
  line('New conversations', convs.reduce((s, c) => s + c.n, 0));
  for (const c of convs) line(`  by ${c.channel}`, c.n);
  if (cols('conversations').includes('referrer')) {
    for (const r of all("SELECT COALESCE(NULLIF(referrer, ''), '(not known)') r, COUNT(*) n FROM conversations WHERE business_id = ? AND created_at >= ? GROUP BY r ORDER BY n DESC LIMIT 8", id, since)) line(`  came from ${r.r}`, r.n);
  }
  line('Open right now', one("SELECT COUNT(*) n FROM conversations WHERE business_id = ? AND status = 'open'", id).n);
  line('Unread right now', one('SELECT COUNT(*) n FROM conversations WHERE business_id = ? AND unread_count > 0', id).n);
  line('Total contacts / opted out', `${one('SELECT COUNT(*) n FROM contacts WHERE business_id = ?', id).n} / ${one('SELECT COUNT(*) n FROM contacts WHERE business_id = ? AND opted_out_at IS NOT NULL', id).n}`);

  h('Replies to customer messages (texts, chat, Messenger, email)');
  const msgs = all(
    `SELECT m.conversation_id c, m.direction d, m.automated a, m.kind k, m.created_at t, m.author_id au FROM messages m JOIN conversations v ON v.id = m.conversation_id
      WHERE v.business_id = ? AND m.created_at >= ? ORDER BY m.conversation_id, m.created_at`, id, since);
  const byConv = new Map();
  for (const m of msgs) (byConv.get(m.c) ?? byConv.set(m.c, []).get(m.c)).push(m);
  const staff = [], firstAny = [];
  let asked = 0, unanswered = 0;
  for (const list of byConv.values()) {
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (m.d !== 'in' || m.k !== 'text') continue;
      // A customer message after which the business hadn't yet replied.
      if (i > 0 && list[i - 1].d === 'in' && list[i - 1].k === 'text') continue;
      asked++;
      const t = Date.parse(m.t);
      const reply = list.slice(i + 1).find((x) => x.d === 'out');
      const human = list.slice(i + 1).find((x) => x.d === 'out' && x.a === 0);
      if (!reply) unanswered++;
      else firstAny.push(Date.parse(reply.t) - t);
      if (human) staff.push(Date.parse(human.t) - t);
    }
  }
  line('Customer messages waiting for a reply', asked);
  line('Got any reply (you, AI or auto)', `${firstAny.length} (${pct(firstAny.length, asked)})`);
  line('Never replied to', `${unanswered} (${pct(unanswered, asked)})`);
  if (firstAny.length) line('Median time to first reply (any)', mins(median(firstAny)));
  if (staff.length) {
    line('Median time to your own reply', mins(median(staff)));
    line('Your replies within 5 min / 1 hour', `${pct(staff.filter((x) => x <= 300000).length, staff.length)} / ${pct(staff.filter((x) => x <= 3600000).length, staff.length)}`);
  }
  line('Messages sent by you / auto / AI', [0, 1, 2].map((a) => msgs.filter((m) => m.d === 'out' && m.a === a).length).join(' / '));
  if (has('assistant_log')) {
    for (const r of all('SELECT action, COUNT(*) n FROM assistant_log WHERE business_id = ? AND created_at >= ? GROUP BY action', id, since)) line(`  AI chat assistant: ${r.action}`, r.n);
  }

  h('Calls');
  const callCols = cols('calls');
  const calls = all('SELECT * FROM calls WHERE business_id = ? AND created_at >= ?', id, since);
  line('Calls', calls.length);
  const ai = calls.filter((c) => c.ai_handled);
  const human = calls.filter((c) => !c.ai_handled);
  line('  answered by you', `${human.filter((c) => c.status === 'answered').length} (${pct(human.filter((c) => c.status === 'answered').length, calls.length)})`);
  line('  missed', `${human.filter((c) => c.status === 'missed').length} (${pct(human.filter((c) => c.status === 'missed').length, calls.length)})`);
  line('  missed but left a voicemail', human.filter((c) => c.status === 'missed' && c.has_voicemail).length);
  line('  answered by the AI receptionist', ai.length);
  for (const o of [...new Set(ai.map((c) => c.ai_outcome || 'answered'))]) line(`    AI outcome: ${o}`, ai.filter((c) => (c.ai_outcome || 'answered') === o).length);
  const aiDur = ai.map((c) => c.duration).filter(Boolean);
  if (aiDur.length) line('    median AI call length', mins(median(aiDur) * 1000));
  if (callCols.includes('forwarded_from')) line('  came via your landline (forwarded)', calls.filter((c) => c.forwarded_from).length);
  // Missed calls that never got a reply of any kind (call back, text, voicemail answered).
  let missedNoFollowUp = 0;
  for (const c of human.filter((x) => x.status === 'missed')) {
    const after = one("SELECT COUNT(*) n FROM messages WHERE conversation_id = ? AND direction = 'out' AND automated = 0 AND created_at > ?", c.conversation_id, c.created_at).n;
    if (!after) missedNoFollowUp++;
  }
  line('  missed calls with no reply from you since', missedNoFollowUp);
  const hours = Array(24).fill(0);
  for (const c of human.filter((x) => x.status === 'missed')) hours[new Date(c.created_at).toLocaleString('en-AU', { timeZone: b.timezone || 'Australia/Sydney', hour: 'numeric', hour12: false }) % 24]++;
  const busy = hours.map((n, hr) => [hr, n]).filter((x) => x[1]).sort((a, z) => z[1] - a[1]).slice(0, 4);
  if (busy.length) line('  most missed calls at (local hour)', busy.map(([hr, n]) => `${hr}:00 (${n})`).join(', '));

  h('Follow-ups (hang-ups, after hours, waiting reminders)');
  const tagged = (name) => (has('conversation_tags') ? one('SELECT COUNT(*) n FROM conversation_tags ct JOIN tags t ON t.id = ct.tag_id JOIN conversations v ON v.id = ct.conversation_id WHERE v.business_id = ? AND t.name = ? COLLATE NOCASE AND ct.created_at >= ?', id, name, since).n : 0);
  const hungUp = ai.filter((c) => c.ai_outcome === 'hung_up');
  line('Callers who hung up on the AI', `${hungUp.length} (${pct(hungUp.length, ai.length)} of AI calls)`);
  // Of those, how many were followed up: a reply from you, or the customer got back in touch.
  let hungUpFollowed = 0;
  for (const c of hungUp) {
    const n = one("SELECT COUNT(*) n FROM messages WHERE conversation_id = ? AND created_at > ? AND ((direction = 'out' AND automated = 0) OR (direction = 'in' AND kind IN ('text', 'call')))", c.conversation_id, c.created_at).n;
    if (n) hungUpFollowed++;
  }
  line('  followed up (you replied or they came back)', `${hungUpFollowed} (${pct(hungUpFollowed, hungUp.length)})`);
  line('Conversations tagged Call back', tagged('Call back'));
  const ahReq = one("SELECT COUNT(*) n FROM messages m JOIN conversations v ON v.id = m.conversation_id WHERE v.business_id = ? AND m.kind = 'callback' AND m.body LIKE 'After-hours appointment request%' AND m.created_at >= ?", id, since).n;
  line('After-hours appointment requests', ahReq);
  line('  conversations tagged after-hours-appointment', tagged('after-hours-appointment'));
  if (cols('conversations').includes('waiting_nudged_at')) line('Waiting-for-reply reminders sent', one('SELECT COUNT(*) n FROM conversations WHERE business_id = ? AND waiting_nudged_at >= ?', id, since).n);

  h('Reviews');
  const rv = one('SELECT COUNT(*) n, AVG(NULLIF(rating, 0)) avg, SUM(reply IS NOT NULL) replied FROM reviews WHERE business_id = ? AND review_created_at >= ?', id, since);
  const allRv = one('SELECT COUNT(*) n, AVG(NULLIF(rating, 0)) avg FROM reviews WHERE business_id = ?', id);
  line('Google reviews (all time) / average', `${allRv.n} / ${allRv.avg ? allRv.avg.toFixed(2) : '–'}★`);
  line('New reviews / average', `${rv.n} / ${rv.avg ? rv.avg.toFixed(2) : '–'}★`);
  line('  replied to', `${rv.replied ?? 0} (${pct(rv.replied ?? 0, rv.n)})`);
  line('  3★ or lower', one('SELECT COUNT(*) n FROM reviews WHERE business_id = ? AND review_created_at >= ? AND rating BETWEEN 1 AND 3', id, since).n);
  if (cols('reviews').includes('via_qr')) line('  via the shop QR code', one('SELECT COUNT(*) n FROM reviews WHERE business_id = ? AND review_created_at >= ? AND via_qr = 1', id, since).n);
  if (has('review_requests')) {
    const rr = one('SELECT COUNT(*) n, SUM(automatic) auto, SUM(clicked_at IS NOT NULL) clicked FROM review_requests WHERE business_id = ? AND sent_at >= ?', id, since);
    line('Review requests sent (automatic)', `${rr.n} (${rr.auto ?? 0})`);
    line('  link opened', `${rr.clicked ?? 0} (${pct(rr.clicked ?? 0, rr.n)})`);
    line('  new reviews per request sent', rr.n ? (rv.n / rr.n).toFixed(2) : '–');
  }
  if (has('review_qr_scans')) line('QR code scans', one('SELECT COUNT(*) n FROM review_qr_scans s JOIN review_qr_codes q ON q.id = s.qr_id WHERE q.business_id = ? AND s.scanned_at >= ?', id, since).n);

  if (has('appointments')) {
    h('Bookings');
    const ap = all('SELECT status, source, starts_at, reminder_day_at, reminder_soon_at FROM appointments WHERE business_id = ? AND created_at >= ?', id, since);
    line('Bookings made', ap.length);
    for (const s of [...new Set(ap.map((a) => a.source))]) line(`  from ${s}`, ap.filter((a) => a.source === s).length);
    const past = ap.filter((a) => a.starts_at && a.starts_at < new Date().toISOString());
    for (const s of ['confirmed', 'arrived', 'no_show', 'cancelled', 'booked']) line(`  past bookings: ${s}`, past.filter((a) => a.status === s).length);
    const closedOut = past.filter((a) => a.status === 'arrived' || a.status === 'no_show').length;
    line('  no-show rate (of arrived + no-show)', pct(past.filter((a) => a.status === 'no_show').length, closedOut));
    line('  past bookings never marked arrived/no-show', past.filter((a) => a.status === 'booked' || a.status === 'confirmed').length);
    line('  without a set time', ap.filter((a) => !a.starts_at).length);
    line('  reminders sent (evening / 2 hours)', `${ap.filter((a) => a.reminder_day_at).length} / ${ap.filter((a) => a.reminder_soon_at).length}`);
  }

  h('Marketing');
  if (has('campaign_recipients')) {
    for (const r of all('SELECT r.status, COUNT(*) n FROM campaign_recipients r JOIN campaigns c ON c.id = r.campaign_id WHERE c.business_id = ? AND COALESCE(r.sent_at, c.created_at) >= ? GROUP BY r.status', id, since)) line(`Campaign messages: ${r.status}`, r.n);
  }
  if (has('social_posts')) {
    for (const r of all('SELECT status, COUNT(*) n FROM social_posts WHERE business_id = ? AND created_at >= ? GROUP BY status', id, since)) line(`Social posts: ${r.status}`, r.n);
    const next = one("SELECT MIN(scheduled_at) t FROM social_posts WHERE business_id = ? AND status = 'scheduled'", id).t;
    line('Next scheduled post', next ? next.slice(0, 10) : 'none');
  }

  h('SEO');
  if (has('seo_audits')) {
    const a = one('SELECT score, created_at FROM seo_audits WHERE business_id = ? ORDER BY created_at DESC LIMIT 1', id);
    line('Latest website check', a ? `${a.score}/100 on ${a.created_at.slice(0, 10)}` : 'never run');
  }
  if (has('search_console_links')) line('Search Console connected', one('SELECT COUNT(*) n FROM search_console_links WHERE business_id = ?', id).n ? 'yes' : 'no');

  h('Connections');
  for (const c of all('SELECT provider, last_synced_at, last_error FROM connections WHERE business_id = ?', id)) {
    line(`  ${c.provider}`, c.last_error ? `ERROR: ${String(c.last_error).replace(/\d{6,}/g, '###').slice(0, 90)}` : `ok${c.last_synced_at ? `, synced ${c.last_synced_at.slice(0, 16)}` : ''}`);
  }
}

h('Server');
try {
  line('Database size', `${(fs.statSync(file).size / 1048576).toFixed(1)} MB`);
  const dir = path.join(path.dirname(file), 'backups');
  const backups = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.gz')).sort() : [];
  line('Backups kept / newest', `${backups.length} / ${backups.at(-1) ?? 'none'}`);
} catch (e) {
  line('Database/backups', `couldn't read (${e.message})`);
}
console.log(out.join('\n'));
