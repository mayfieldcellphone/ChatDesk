import { Router } from 'express';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { all, get, newId, now, run, type Business, type Connection, type Review } from './db';
import { requireAuth } from './auth';
import { locationReviewLink, reviewLink } from './google';
import { publicUrl } from './twilio';
import { rateLimit } from './rateLimit';

/**
 * In-store review QR codes. A printed code opens ChatBird's short link (/q/…), which counts the scan
 * and goes straight on to Google's "write a review" page for that location. Reviews then arrive in
 * ChatBird as usual; one that comes in soon after a scan of that location is marked "via QR code".
 */
const QR_WINDOW_MS = 3 * 60 * 60 * 1000;

export const qrUrl = (code: string) => `${publicUrl()}/q/${code}`;

type Destination = 'google' | 'facebook' | 'choose';
const DESTINATIONS: Destination[] = ['google', 'facebook', 'choose'];

/** The Google "write a review" page for the location. */
function target(businessId: string, connectionId: string | null) {
  const connection = connectionId ? get<Connection>('SELECT * FROM connections WHERE id = ? AND business_id = ?', connectionId, businessId) : undefined;
  const business = get<Business>('SELECT * FROM businesses WHERE id = ?', businessId)!;
  return (connection && locationReviewLink(connection)) || reviewLink(business);
}

/** The connected Facebook Page's reviews (recommendations) page. */
function facebookTarget(businessId: string) {
  const page = get<Connection>("SELECT * FROM connections WHERE business_id = ? AND provider = 'facebook' ORDER BY created_at LIMIT 1", businessId);
  return page ? `https://www.facebook.com/${encodeURIComponent(page.external_id)}/reviews` : null;
}

/** Whether a code with this destination has somewhere to send people. */
function works(businessId: string, connectionId: string | null, destination: Destination) {
  if (destination === 'facebook') return Boolean(facebookTarget(businessId));
  if (destination === 'choose') return Boolean(target(businessId, connectionId) && facebookTarget(businessId));
  return Boolean(target(businessId, connectionId));
}

/** Called by the review sync with newly arrived reviews: marks those that followed a scan. */
export function markQrReviews(connectionId: string, reviews: Review[]) {
  for (const r of reviews) {
    const from = new Date(Date.parse(r.review_created_at) - QR_WINDOW_MS).toISOString();
    const scan = get<{ label: string }>(
      `SELECT q.label FROM review_qr_scans s JOIN review_qr_codes q ON q.id = s.qr_id
        WHERE q.connection_id = ? AND s.scanned_at BETWEEN ? AND ? ORDER BY s.scanned_at DESC LIMIT 1`,
      connectionId, from, r.review_created_at,
    );
    if (scan) run('UPDATE reviews SET via_qr = ? WHERE id = ?', scan.label, r.id);
  }
}

// ---------- Public: the printed code's link ----------

export const qrRedirectRouter = Router();
type QrLookup = { id: string; business_id: string; connection_id: string | null; destination: Destination; code: string };
const findCode = (code: string) => get<QrLookup>('SELECT id, business_id, connection_id, destination, code FROM review_qr_codes WHERE code = ?', code);
const gone = (res: import('express').Response) => res.status(404).type('text').send('This review code isn’t active any more.');

qrRedirectRouter.get('/:code', rateLimit('qr-scan', 120, 60 * 1000), (req, res) => {
  const qr = findCode(req.params.code);
  if (!qr) return gone(res);
  const google = target(qr.business_id, qr.connection_id);
  const facebook = facebookTarget(qr.business_id);
  // A 'choose' code with only one place set up goes straight there.
  const destination = qr.destination === 'choose' && !(google && facebook) ? (google ? 'google' : 'facebook') : qr.destination;
  const link = destination === 'facebook' ? facebook : destination === 'google' ? google : null;
  if (destination !== 'choose' && !link) return gone(res);
  const scanId = newId();
  run('INSERT INTO review_qr_scans (id, qr_id, scanned_at, platform) VALUES (?, ?, ?, ?)', scanId, qr.id, now(), destination === 'choose' ? null : destination);
  res.set('Cache-Control', 'no-store');
  if (link) return res.redirect(302, link);
  const business = get<Business>('SELECT * FROM businesses WHERE id = ?', qr.business_id)!;
  const location = qr.connection_id ? get<Connection>('SELECT name FROM connections WHERE id = ?', qr.connection_id) : undefined;
  res.type('html').send(choosePage(location?.name ?? business.name, business.color, `/q/${qr.code}/go?s=${scanId}`));
});

/** From the choose page: note which button they tapped, then on to that review page. */
qrRedirectRouter.get('/:code/go', rateLimit('qr-scan', 120, 60 * 1000), (req, res) => {
  const qr = findCode(req.params.code);
  if (!qr) return gone(res);
  const platform = req.query.to === 'facebook' ? 'facebook' : 'google';
  const link = platform === 'facebook' ? facebookTarget(qr.business_id) : target(qr.business_id, qr.connection_id);
  if (!link) return gone(res);
  if (typeof req.query.s === 'string') run('UPDATE review_qr_scans SET platform = ? WHERE id = ? AND qr_id = ? AND platform IS NULL', platform, req.query.s, qr.id);
  res.set('Cache-Control', 'no-store').redirect(302, link);
});

/** The page a 'choose' code opens on the customer's phone: two big buttons. */
function choosePage(name: string, color: string, go: string) {
  const colour = /^#[0-9a-f]{6}$/i.test(color) ? color : '#087565';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Review ${escape(name)}</title>
<style>
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: #f8fafc; color: #0f1e36; display: flex; min-height: 100vh; align-items: center; justify-content: center; }
  main { width: 100%; max-width: 420px; padding: 28px 20px; text-align: center; }
  .stars { color: #f5a623; font-size: 34px; letter-spacing: 3px; }
  h1 { font-size: 24px; margin: 10px 0 6px; }
  p { color: #475569; margin: 0 0 24px; line-height: 1.5; }
  a { display: flex; align-items: center; justify-content: center; gap: 10px; text-decoration: none; font-weight: 700; font-size: 18px; border-radius: 14px; padding: 18px; margin-bottom: 14px; }
  .g { background: #fff; color: #0f1e36; border: 2px solid #e2e8f0; }
  .f { background: #1877f2; color: #fff; }
  .name { margin-top: 18px; font-size: 14px; color: ${colour}; font-weight: 700; }
</style></head><body><main>
  <div class="stars">★★★★★</div>
  <h1>Thanks for choosing us!</h1>
  <p>Where would you like to leave your review? It only takes a minute and really helps a small local business.</p>
  <a class="g" href="${go}&to=google"><svg width="22" height="22" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.9 6.1C12.5 13.6 17.8 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z"/><path fill="#FBBC05" d="M10.6 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.2-8.5 2.2-6.2 0-11.5-4.1-13.4-9.7l-7.9 6.1C6.6 42.6 14.6 48 24 48z"/></svg>Review on Google</a>
  <a class="f" href="${go}&to=facebook"><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path fill="#fff" d="M24 12a12 12 0 1 0-13.9 11.9v-8.4H7.1V12h3V9.4c0-3 1.8-4.7 4.5-4.7 1.3 0 2.7.2 2.7.2v3h-1.5c-1.5 0-2 .9-2 1.9V12h3.4l-.5 3.5h-2.9v8.4A12 12 0 0 0 24 12z"/></svg>Review on Facebook</a>
  <div class="name">${escape(name)}</div>
</main></body></html>`;
}

// ---------- Owner: Reviews → QR codes ----------

export const reviewQrRouter = Router();
reviewQrRouter.use(requireAuth);

interface QrRow {
  id: string;
  code: string;
  label: string;
  connection_id: string | null;
  destination: Destination;
  created_at: string;
}

reviewQrRouter.get('/', (req, res) => {
  const { businessId } = req.session!;
  const monthAgo = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const codes = all<QrRow>('SELECT * FROM review_qr_codes WHERE business_id = ? ORDER BY created_at', businessId).map((q) => {
    const stats = get<{ total: number; month: number; last: string | null; google: number; facebook: number }>(
      `SELECT COUNT(*) AS total, COALESCE(SUM(scanned_at > ?), 0) AS month, MAX(scanned_at) AS last,
              COALESCE(SUM(platform = 'google'), 0) AS google, COALESCE(SUM(platform = 'facebook'), 0) AS facebook FROM review_qr_scans WHERE qr_id = ?`,
      monthAgo, q.id,
    )!;
    const reviews = get<{ n: number }>('SELECT COUNT(*) AS n FROM reviews WHERE business_id = ? AND connection_id IS ? AND via_qr = ?', businessId, q.connection_id, q.label)!.n;
    return { id: q.id, label: q.label, connectionId: q.connection_id, destination: q.destination, url: qrUrl(q.code), scans: stats.total, scansThisMonth: stats.month, lastScan: stats.last, toGoogle: stats.google, toFacebook: stats.facebook, reviews, working: works(businessId, q.connection_id, q.destination) };
  });
  const locations = all<Connection>("SELECT * FROM connections WHERE business_id = ? AND provider = 'google' ORDER BY created_at", businessId).map((c) => ({ id: c.id, name: c.name }));
  res.json({ codes, locations, facebookConnected: Boolean(facebookTarget(businessId)) });
});

reviewQrRouter.post('/', (req, res) => {
  const { businessId } = req.session!;
  const label = String(req.body.label ?? '').trim().slice(0, 40) || 'Counter';
  const connectionId = req.body.connectionId ? get<{ id: string }>("SELECT id FROM connections WHERE id = ? AND business_id = ? AND provider = 'google'", String(req.body.connectionId), businessId)?.id ?? null : null;
  const destination: Destination = DESTINATIONS.includes(req.body.destination) ? req.body.destination : 'google';
  if (destination !== 'facebook' && !target(businessId, connectionId)) return res.status(400).json({ error: 'Connect Google Business Profile or add your review link on this page first.' });
  if (destination !== 'google' && !facebookTarget(businessId)) return res.status(400).json({ error: 'Connect your Facebook Page on the Integrations page first.' });
  if (get('SELECT 1 FROM review_qr_codes WHERE business_id = ? AND label = ? COLLATE NOCASE AND connection_id IS ?', businessId, label, connectionId)) {
    return res.status(400).json({ error: 'There’s already a code with that name' });
  }
  const id = newId();
  run(
    'INSERT INTO review_qr_codes (id, business_id, code, label, connection_id, destination, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    id, businessId, crypto.randomBytes(5).toString('base64url'), label, connectionId, destination, now(),
  );
  res.status(201).json({ id });
});

reviewQrRouter.delete('/:id', (req, res) => {
  const result = run('DELETE FROM review_qr_codes WHERE id = ? AND business_id = ?', req.params.id, req.session!.businessId);
  res.status(result.changes ? 200 : 404).json({ ok: Boolean(result.changes) });
});

const loadCode = (id: string, businessId: string) => get<QrRow>('SELECT * FROM review_qr_codes WHERE id = ? AND business_id = ?', id, businessId);

/** The code as SVG (sharp at any print size), or PNG for apps that want a picture. */
reviewQrRouter.get('/:id/qr.:ext(svg|png)', async (req, res) => {
  const q = loadCode(req.params.id, req.session!.businessId);
  if (!q) return res.sendStatus(404);
  const options = { errorCorrectionLevel: 'M' as const, margin: 2, color: { dark: '#0F1E36', light: '#FFFFFF' } };
  const name = `review-qr-${q.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  if (req.params.ext === 'svg') {
    res.type('image/svg+xml').set('Content-Disposition', `inline; filename="${name}.svg"`).send(await QRCode.toString(qrUrl(q.code), { ...options, type: 'svg' }));
  } else {
    res.type('image/png').set('Content-Disposition', `attachment; filename="${name}.png"`).send(await QRCode.toBuffer(qrUrl(q.code), { ...options, width: 1200 }));
  }
});

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** A printable counter card: big code, stars, a short ask, the business name. Two to an A4 page. */
reviewQrRouter.get('/:id/print', async (req, res) => {
  const { businessId } = req.session!;
  const q = loadCode(req.params.id, businessId);
  if (!q) return res.sendStatus(404);
  const business = get<Business>('SELECT * FROM businesses WHERE id = ?', businessId)!;
  const location = q.connection_id ? get<Connection>('SELECT name FROM connections WHERE id = ?', q.connection_id) : undefined;
  const svg = await QRCode.toString(qrUrl(q.code), { type: 'svg', errorCorrectionLevel: 'M', margin: 1, color: { dark: '#0F1E36', light: '#FFFFFF' } });
  const name = escape(location?.name ?? business.name);
  const colour = /^#[0-9a-f]{6}$/i.test(business.color) ? business.color : '#087565';
  const card = `
    <div class="card">
      <div class="stars">★★★★★</div>
      <h1>Happy with your repair?</h1>
      <p class="ask">Scan to leave us a quick ${q.destination === 'facebook' ? 'Facebook review' : q.destination === 'choose' ? 'review on Google or Facebook' : 'Google review'}. It really helps a small local business.</p>
      <div class="qr">${svg}</div>
      <p class="how">Open your phone camera and point it at the code</p>
      <div class="name">${name}</div>
    </div>`;
  res.type('html').send(`<!doctype html><html><head><meta charset="utf-8"><title>Review QR · ${escape(q.label)}</title>
<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@500;700;800&display=swap" rel="stylesheet">
<style>
  @page { size: A4; margin: 10mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: "Plus Jakarta Sans", system-ui, sans-serif; color: #0F1E36; background: #f1f5f9; }
  .bar { padding: 12px 16px; background: #0F1E36; color: #fff; display: flex; gap: 12px; align-items: center; font-size: 14px; }
  .bar button { background: ${colour}; color: #fff; border: 0; border-radius: 6px; padding: 8px 16px; font: inherit; font-weight: 700; cursor: pointer; }
  .sheet { display: flex; flex-wrap: wrap; gap: 10mm; justify-content: center; padding: 10mm; }
  .card { width: 90mm; height: 130mm; background: #fff; border: 2px solid ${colour}; border-radius: 6mm; padding: 8mm 7mm; text-align: center; display: flex; flex-direction: column; align-items: center; }
  .stars { color: #F5A623; font-size: 26pt; letter-spacing: 2pt; line-height: 1; }
  h1 { font-size: 17pt; margin: 3mm 0 2mm; }
  .ask { font-size: 10pt; color: #475569; margin: 0 0 4mm; line-height: 1.4; }
  .qr { width: 58mm; height: 58mm; }
  .qr svg { width: 100%; height: 100%; }
  .how { font-size: 8.5pt; color: #64748b; margin: 2mm 0 0; }
  .name { margin-top: auto; background: ${colour}; color: #fff; font-weight: 800; font-size: 12pt; padding: 2.5mm 5mm; border-radius: 3mm; width: 100%; }
  @media print { body { background: #fff; } .bar { display: none; } .sheet { padding: 0; } }
</style></head><body>
<div class="bar"><button onclick="print()">Print</button><span>Two cards per A4 page. Cut them out, or print on card and fold into a stand.</span></div>
<div class="sheet">${card}${card}</div>
</body></html>`);
});
