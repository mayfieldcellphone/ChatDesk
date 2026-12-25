import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const databaseFile = process.env.DATABASE_FILE || path.join(process.cwd(), 'data', 'chatdesk.db');
fs.mkdirSync(path.dirname(databaseFile), { recursive: true });
const file = databaseFile;

export const db = new DatabaseSync(file);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS businesses (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    widget_key TEXT NOT NULL UNIQUE,
    color TEXT NOT NULL DEFAULT '#2563eb',
    greeting TEXT NOT NULL DEFAULT 'Hi there! How can we help? Send us a message and we''ll reply right here or by text.',
    sms_number TEXT UNIQUE,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS contacts (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    phone TEXT,
    email TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS contacts_phone ON contacts(business_id, phone);

  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    channel TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    visitor_token TEXT,
    page_url TEXT,
    unread_count INTEGER NOT NULL DEFAULT 0,
    last_message_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS conversations_inbox ON conversations(business_id, status, last_message_at);

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
    channel TEXT NOT NULL,
    body TEXT NOT NULL,
    author_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS messages_conversation ON messages(conversation_id, created_at);

  CREATE TABLE IF NOT EXISTS saved_replies (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS saved_replies_business ON saved_replies(business_id, title);
`);

// The first release limited channel to webchat/sms with a CHECK constraint, which SQLite can't alter.
// Rebuild those tables without it so Facebook and Instagram conversations fit (SQLite's documented
// create-copy-drop-rename procedure). The channel is validated in code instead.
function dropChannelCheck(table: string) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) as { sql: string } | undefined;
  if (!row || !/CHECK \(channel IN/.test(row.sql)) return;
  const sql = row.sql
    .replace(/\s*CHECK \(channel IN \([^)]*\)\)/, '')
    .replace(/^CREATE TABLE "?\w+"?/, `CREATE TABLE ${table}_rebuild`);
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN');
    db.exec(sql);
    db.exec(`INSERT INTO ${table}_rebuild SELECT * FROM ${table}; DROP TABLE ${table}; ALTER TABLE ${table}_rebuild RENAME TO ${table};`);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}
dropChannelCheck('conversations');
dropChannelCheck('messages');
// Dropping a table drops its indexes; recreate them.
db.exec(`
  CREATE INDEX IF NOT EXISTS conversations_inbox ON conversations(business_id, status, last_message_at);
  CREATE INDEX IF NOT EXISTS messages_conversation ON messages(conversation_id, created_at);
`);

// Columns added after the first release. SQLite has no ADD COLUMN IF NOT EXISTS, so check first.
function addColumn(table: string, column: string, definition: string) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!columns.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
addColumn('businesses', 'hours_enabled', 'INTEGER NOT NULL DEFAULT 0');
addColumn('businesses', 'timezone', "TEXT NOT NULL DEFAULT 'Australia/Sydney'");
addColumn('businesses', 'hours', 'TEXT');
addColumn(
  'businesses',
  'away_message',
  "TEXT NOT NULL DEFAULT 'Thanks for your message! We''re closed right now, but we''ll reply as soon as we open.'",
);
addColumn('businesses', 'ai_notes', "TEXT NOT NULL DEFAULT ''");
addColumn('users', 'notify_email', 'INTEGER NOT NULL DEFAULT 1');
addColumn('conversations', 'last_auto_reply_at', 'TEXT');
addColumn('conversations', 'last_email_alert_at', 'TEXT');
addColumn('messages', 'automated', 'INTEGER NOT NULL DEFAULT 0');
// Phone calls. Calls and voicemails live in the conversation timeline as messages on the 'sms'
// (phone number) channel, distinguished by kind.
addColumn('messages', 'kind', "TEXT NOT NULL DEFAULT 'text'");
addColumn('messages', 'recording_sid', 'TEXT');
addColumn('messages', 'duration', 'INTEGER');
addColumn('businesses', 'forward_number', 'TEXT');
addColumn('businesses', 'ring_seconds', 'INTEGER NOT NULL DEFAULT 20');
addColumn(
  'businesses',
  'voicemail_greeting',
  "TEXT NOT NULL DEFAULT 'Thanks for calling. Sorry we can''t take your call right now. Please leave your name, number and a short message after the beep, and we''ll get back to you soon.'",
);
addColumn('businesses', 'missed_call_text_enabled', 'INTEGER NOT NULL DEFAULT 1');
addColumn(
  'businesses',
  'missed_call_text',
  "TEXT NOT NULL DEFAULT 'Sorry we missed your call! How can we help? Reply to this text and we''ll get back to you.'",
);
addColumn('users', 'phone', 'TEXT');
addColumn('conversations', 'last_missed_text_at', 'TEXT');
// Connected accounts (Google Business Profile, Facebook, Instagram) and reviews.
addColumn('contacts', 'facebook_id', 'TEXT');
addColumn('conversations', 'connection_id', 'TEXT');
addColumn('contacts', 'instagram_id', 'TEXT');
addColumn('messages', 'external_id', 'TEXT');
addColumn('businesses', 'review_link', 'TEXT');
addColumn('businesses', 'website_url', 'TEXT');
addColumn('businesses', 'website_imported_at', 'TEXT');
addColumn(
  'businesses',
  'review_request_text',
  "TEXT NOT NULL DEFAULT 'Hi {name}, thanks for choosing {business}! If you have a minute, we''d really appreciate a quick review: {link}'",
);

// Widget placement and menu, and forwarding website enquiries to a RepairBill dashboard.
addColumn('businesses', 'widget_position', "TEXT NOT NULL DEFAULT 'right'");
addColumn('businesses', 'widget_offset_x', 'INTEGER NOT NULL DEFAULT 20');
addColumn('businesses', 'widget_offset_y', 'INTEGER NOT NULL DEFAULT 20');
addColumn('businesses', 'widget_quote', 'INTEGER NOT NULL DEFAULT 1');
addColumn('businesses', 'widget_callback', 'INTEGER NOT NULL DEFAULT 1');
// Quick buttons (Chat / Get a quote / Call back) shown above the closed chat button.
addColumn('businesses', 'widget_buttons', 'INTEGER NOT NULL DEFAULT 1');
addColumn('businesses', 'widget_call_number', 'TEXT');
addColumn('businesses', 'repairbill_url', 'TEXT');
addColumn('businesses', 'repairbill_key', 'TEXT');
addColumn('businesses', 'repairbill_last_sent_at', 'TEXT');
addColumn('businesses', 'repairbill_last_error', 'TEXT');
// Where customers' answers to emails from the inbox go (default: the owner's login email).
addColumn('businesses', 'reply_email', 'TEXT');
// Private token in the address a website's own server posts its forms to (leads.ts).
addColumn('businesses', 'lead_token', 'TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS businesses_lead_token ON businesses(lead_token) WHERE lead_token IS NOT NULL');
// Automatic confirmation sent to customers who book on the website (leads.ts). Off until switched on.
addColumn('businesses', 'booking_reply_enabled', 'INTEGER NOT NULL DEFAULT 0');
addColumn(
  'businesses',
  'booking_reply_text',
  "TEXT NOT NULL DEFAULT 'Hi {name}, thanks for booking with {business}! We''ve got your {device} booked in for {when}. Reply to this message if you need to change the time.'",
);

db.exec(`
  CREATE TABLE IF NOT EXISTS calls (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    call_sid TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL CHECK (status IN ('ringing', 'answered', 'missed')),
    has_voicemail INTEGER NOT NULL DEFAULT 0,
    -- Set once the call-ended webhook has been handled; Twilio may send it before or after the voicemail.
    ended INTEGER NOT NULL DEFAULT 0,
    duration INTEGER,
    message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS contacts_facebook ON contacts(business_id, facebook_id);
  CREATE INDEX IF NOT EXISTS contacts_instagram ON contacts(business_id, instagram_id);
  -- Meta can deliver the same message more than once; the unique index makes a second copy fail.
  DROP INDEX IF EXISTS messages_external;
  CREATE UNIQUE INDEX IF NOT EXISTS messages_external_unique ON messages(external_id) WHERE external_id IS NOT NULL;

  CREATE TABLE IF NOT EXISTS connections (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    provider TEXT NOT NULL CHECK (provider IN ('google', 'facebook', 'instagram')),
    -- Google: accounts/{a}/locations/{l}; Facebook: Page ID; Instagram: Instagram account ID.
    external_id TEXT NOT NULL,
    name TEXT NOT NULL,
    -- Encrypted (see crypto.ts). Google keeps a refresh token; Meta uses a non-expiring Page token.
    access_token TEXT NOT NULL,
    refresh_token TEXT,
    token_expires_at TEXT,
    meta TEXT NOT NULL DEFAULT '{}',
    last_synced_at TEXT,
    last_error TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (provider, external_id)
  );

  CREATE TABLE IF NOT EXISTS reviews (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    -- Google's resource name: accounts/{a}/locations/{l}/reviews/{r}
    external_id TEXT NOT NULL UNIQUE,
    author_name TEXT NOT NULL,
    author_photo TEXT,
    rating INTEGER NOT NULL,
    comment TEXT,
    reply TEXT,
    reply_updated_at TEXT,
    review_created_at TEXT NOT NULL,
    review_updated_at TEXT NOT NULL,
    seen INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS reviews_business ON reviews(business_id, review_updated_at);

  -- One login can run several businesses (e.g. several websites). users.business_id is the one
  -- they last had open.
  CREATE TABLE IF NOT EXISTS memberships (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, business_id)
  );
  INSERT OR IGNORE INTO memberships (user_id, business_id, created_at) SELECT id, business_id, created_at FROM users;

  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  -- Server-wide values ChatBird generates for itself (e.g. push notification keys).
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);

// What the AI assistant did with each customer question, for Reports.
db.exec(`
  CREATE TABLE IF NOT EXISTS assistant_log (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
    action TEXT NOT NULL CHECK (action IN ('answer', 'handoff')),
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS assistant_log_business ON assistant_log(business_id, created_at);
  CREATE INDEX IF NOT EXISTS conversations_created ON conversations(business_id, created_at);
  CREATE INDEX IF NOT EXISTS calls_business ON calls(business_id, created_at);
`);
// Weekly summary email (reports.ts): off until switched on; the local date it was last sent.
addColumn('businesses', 'weekly_report', 'INTEGER NOT NULL DEFAULT 0');
addColumn('businesses', 'weekly_report_sent_on', 'TEXT');

// Marketing (campaigns.ts): where an imported contact came from, when they were last in touch before
// ChatBird, and when they unsubscribed from marketing (replied STOP or clicked unsubscribe).
addColumn('contacts', 'source', 'TEXT');
addColumn('contacts', 'last_contact_at', 'TEXT');
addColumn('contacts', 'opted_out_at', 'TEXT');
db.exec(`
  CREATE TABLE IF NOT EXISTS campaigns (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    channel TEXT NOT NULL CHECK (channel IN ('sms', 'email')),
    subject TEXT,
    body TEXT NOT NULL,
    audience TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL CHECK (status IN ('sending', 'paused', 'done', 'cancelled')),
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    finished_at TEXT
  );
  CREATE INDEX IF NOT EXISTS campaigns_business ON campaigns(business_id, created_at);
  CREATE TABLE IF NOT EXISTS campaign_recipients (
    campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'skipped')),
    error TEXT,
    sent_at TEXT,
    PRIMARY KEY (campaign_id, contact_id)
  );
  CREATE INDEX IF NOT EXISTS campaign_recipients_pending ON campaign_recipients(campaign_id, status);
  CREATE INDEX IF NOT EXISTS contacts_email ON contacts(business_id, email);
`);

// AI phone receptionist (receptionist.ts). Off until switched on; numbers are the owner's to enter.
addColumn('businesses', 'receptionist_mode', "TEXT NOT NULL DEFAULT 'off'");
addColumn('businesses', 'receptionist_greeting', "TEXT NOT NULL DEFAULT 'Hi, thanks for calling {business}. I''m the virtual assistant. How can I help? If you''d rather talk to the team, just say so.'");
addColumn('businesses', 'receptionist_voice', "TEXT NOT NULL DEFAULT 'en-AU-Neural2-C'");
addColumn('businesses', 'receptionist_handoff_number', 'TEXT');
addColumn('businesses', 'receptionist_urgent_number', 'TEXT');
addColumn('businesses', 'receptionist_notes', "TEXT NOT NULL DEFAULT ''");
addColumn('businesses', 'pricing_mode', "TEXT NOT NULL DEFAULT 'off'");
addColumn('businesses', 'pricing_rules', "TEXT NOT NULL DEFAULT 'Prices are estimates and are confirmed after a technician inspects the device. Never quote water damage or motherboard repairs. Never offer discounts.'");
addColumn('businesses', 'price_max_age_days', 'INTEGER NOT NULL DEFAULT 60');
// Said before the greeting on every AI-answered call; empty turns it off.
addColumn('businesses', 'receptionist_disclosure', "TEXT NOT NULL DEFAULT 'Just so you know, this call may be handled by an AI assistant.'");
// The shop's street address, for callers (and the chat assistant) asking where to find you.
addColumn('businesses', 'address', "TEXT NOT NULL DEFAULT ''");
addColumn('calls', 'ai_handled', 'INTEGER NOT NULL DEFAULT 0');
addColumn('calls', 'ai_outcome', 'TEXT');
db.exec(`
  CREATE TABLE IF NOT EXISTS price_list (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    model TEXT NOT NULL,
    service TEXT NOT NULL,
    price TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS price_list_business ON price_list(business_id, model);
`);

// Automatic Google review replies (reviewReplies.ts). Off until switched on; only reviews left after
// switching on are ever answered, and a review that already has a reply is never touched.
addColumn('businesses', 'review_reply_mode', "TEXT NOT NULL DEFAULT 'off'");
addColumn('businesses', 'review_reply_since', 'TEXT');
addColumn('businesses', 'review_reply_notes', "TEXT NOT NULL DEFAULT ''");
addColumn('reviews', 'ai_draft', 'TEXT');
addColumn('reviews', 'auto_replied', 'INTEGER NOT NULL DEFAULT 0');
addColumn('reviews', 'reply_error', 'TEXT');

// Promotions (posts.ts): images for posts, served publicly at /media/<id>.jpg so Google, Facebook
// and Instagram can fetch them, and the posts themselves with each channel's result.
db.exec(`
  CREATE TABLE IF NOT EXISTS media (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    mime TEXT NOT NULL,
    data BLOB NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS social_posts (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    caption TEXT NOT NULL,
    media_id TEXT NOT NULL REFERENCES media(id),
    offer TEXT,
    channels TEXT NOT NULL,
    scheduled_at TEXT,
    status TEXT NOT NULL CHECK (status IN ('scheduled', 'posting', 'done', 'partial', 'failed', 'cancelled')),
    results TEXT NOT NULL DEFAULT '{}',
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS social_posts_business ON social_posts(business_id, created_at);

  -- Auto posts: a run of scheduled posts made from one setup (Marketing → Social posts → Auto posts).
  CREATE TABLE IF NOT EXISTS post_plans (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    settings TEXT NOT NULL,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL
  );
`);
// Automatic review requests (reviewRequests.ts): 'off' | 'on_close'.
addColumn('businesses', 'review_auto_mode', "TEXT NOT NULL DEFAULT 'off'");
addColumn('businesses', 'review_auto_delay_hours', 'INTEGER NOT NULL DEFAULT 2');
addColumn('businesses', 'review_auto_repeat_days', 'INTEGER NOT NULL DEFAULT 180');
// Set when a conversation is closed and a review request is waiting to go out.
addColumn('conversations', 'review_due_at', 'TEXT');
// Lead source (leadSource.ts): how a website visitor found the site, e.g. "Google Maps", and the tags behind it.
addColumn('conversations', 'referrer', 'TEXT');
addColumn('conversations', 'referrer_detail', 'TEXT');
// The number a call was forwarded from (Twilio's ForwardedFrom), e.g. the shop landline.
addColumn('calls', 'forwarded_from', 'TEXT');
// Off by default: a link on the ChatBird server's address can look unfamiliar to customers until it has its own domain.
addColumn('businesses', 'review_track_clicks', 'INTEGER NOT NULL DEFAULT 0');
db.exec(`
  CREATE TABLE IF NOT EXISTS review_requests (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
    automatic INTEGER NOT NULL DEFAULT 0,
    sent_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS review_requests_contact ON review_requests(contact_id, sent_at);
`);
addColumn('review_requests', 'link_token', 'TEXT');
addColumn('review_requests', 'clicked_at', 'TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS review_requests_token ON review_requests(link_token) WHERE link_token IS NOT NULL');
// Reviews widget for the business's own website (public/reviews.js): which reviews it shows.
addColumn('businesses', 'reviews_widget', "TEXT NOT NULL DEFAULT '{}'");
// When a review was shared as a post (Reviews → 📣 Share).
addColumn('reviews', 'shared_at', 'TEXT');
// Holiday hours (hours.ts SpecialDay[]), set from Listings; isOpen() follows them.
addColumn('businesses', 'special_hours', "TEXT NOT NULL DEFAULT '[]'");
db.exec(`
  -- Listings: the business's details as published to Google, Facebook and the website (listings.ts).
  CREATE TABLE IF NOT EXISTS listing_profiles (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    google_connection_id TEXT REFERENCES connections(id) ON DELETE SET NULL,
    facebook_connection_id TEXT REFERENCES connections(id) ON DELETE SET NULL,
    is_main INTEGER NOT NULL DEFAULT 0,
    name TEXT NOT NULL,
    address TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    website TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    hours TEXT,
    special_hours TEXT NOT NULL DEFAULT '[]',
    checklist TEXT NOT NULL DEFAULT '{}',
    published_at TEXT,
    publish_results TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS listing_profiles_business ON listing_profiles(business_id);
`);
db.exec(`
  -- In-store review QR codes (reviewQr.ts): each code opens a Google "write a review" page and counts scans.
  CREATE TABLE IF NOT EXISTS review_qr_codes (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    code TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL,
    connection_id TEXT REFERENCES connections(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS review_qr_scans (
    id TEXT PRIMARY KEY,
    qr_id TEXT NOT NULL REFERENCES review_qr_codes(id) ON DELETE CASCADE,
    scanned_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS review_qr_scans_qr ON review_qr_scans(qr_id, scanned_at);
`);
// Set when a review arrived soon after someone scanned that location's QR code.
addColumn('reviews', 'via_qr', 'TEXT');
// Where a QR code sends people: 'google', 'facebook', or 'choose' (a page with both buttons).
addColumn('review_qr_codes', 'destination', "TEXT NOT NULL DEFAULT 'google'");
// On a 'choose' code: which button they tapped ('google' / 'facebook'), null if they didn't.
addColumn('review_qr_scans', 'platform', 'TEXT');
db.exec(`
  -- Bookings with a date and time (bookings.ts): reminders, confirmations, arrived / no-show.
  CREATE TABLE IF NOT EXISTS appointments (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    starts_at TEXT,
    when_text TEXT NOT NULL DEFAULT '',
    device TEXT NOT NULL DEFAULT '',
    service TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'booked',
    source TEXT NOT NULL DEFAULT 'manual',
    reminder_day_at TEXT,
    reminder_soon_at TEXT,
    no_show_text_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS appointments_business ON appointments(business_id, starts_at);
  CREATE INDEX IF NOT EXISTS appointments_conversation ON appointments(conversation_id);
`);
addColumn('businesses', 'booking_reminders', 'INTEGER NOT NULL DEFAULT 1');
addColumn('businesses', 'reminder_day_text', "TEXT NOT NULL DEFAULT 'Hi {name}, a reminder of your {device} booking at {business} tomorrow ({day}) at {time}. Reply C to confirm or R if you need to change it.'");
addColumn('businesses', 'reminder_soon_text', "TEXT NOT NULL DEFAULT 'Hi {name}, see you at {time} today at {business}, {address}. Running late or need to change? Just reply here.'");
addColumn('businesses', 'no_show_auto', 'INTEGER NOT NULL DEFAULT 0');
addColumn('businesses', 'no_show_text', "TEXT NOT NULL DEFAULT 'Hi {name}, sorry we missed you today at {business}! Would you like to rebook your {device} repair? Just reply with a day and time that suits.'");
// Say who's calling when the owner answers a call ChatBird puts through (voice.ts /whisper).
addColumn('businesses', 'call_whisper', 'INTEGER NOT NULL DEFAULT 1');
// Photos in conversations (media.ts). Customers' photos are private: only the team can see them.
addColumn('messages', 'media_id', 'TEXT');
addColumn('media', 'private', 'INTEGER NOT NULL DEFAULT 0');
// Starter saved replies (address, hours, review link) were added once.
addColumn('businesses', 'saved_replies_seeded', 'INTEGER NOT NULL DEFAULT 0');
addColumn('social_posts', 'plan_id', 'TEXT REFERENCES post_plans(id) ON DELETE SET NULL');

export type Channel = 'webchat' | 'sms' | 'facebook' | 'instagram' | 'email';

export interface Business {
  id: string;
  name: string;
  widget_key: string;
  color: string;
  greeting: string;
  sms_number: string | null;
  hours_enabled: number;
  timezone: string;
  /** JSON-encoded WeeklyHours (see hours.ts); null means the default hours. */
  hours: string | null;
  away_message: string;
  ai_notes: string;
  forward_number: string | null;
  ring_seconds: number;
  voicemail_greeting: string;
  missed_call_text_enabled: number;
  missed_call_text: string;
  review_link: string | null;
  review_request_text: string;
  website_url: string | null;
  website_imported_at: string | null;
  widget_position: 'left' | 'right';
  widget_offset_x: number;
  widget_offset_y: number;
  widget_quote: number;
  widget_callback: number;
  widget_buttons: number;
  widget_call_number: string | null;
  repairbill_url: string | null;
  repairbill_key: string | null;
  repairbill_last_sent_at: string | null;
  repairbill_last_error: string | null;
  reply_email: string | null;
  lead_token: string | null;
  booking_reply_enabled: number;
  booking_reply_text: string;
  assistant_mode: 'off' | 'always' | 'after_hours' | 'no_reply';
  assistant_handoff: string;
  weekly_report: number;
  weekly_report_sent_on: string | null;
  review_reply_mode: 'off' | 'draft' | 'positive' | 'all';
  review_reply_since: string | null;
  review_reply_notes: string;
  receptionist_mode: 'off' | 'always' | 'after_hours' | 'no_answer';
  receptionist_greeting: string;
  receptionist_voice: string;
  receptionist_handoff_number: string | null;
  receptionist_urgent_number: string | null;
  receptionist_notes: string;
  receptionist_disclosure: string;
  review_auto_mode: 'off' | 'on_close';
  review_auto_delay_hours: number;
  review_auto_repeat_days: number;
  review_track_clicks: number;
  reviews_widget: string;
  special_hours: string;
  call_whisper: number;
  seo_schema_inject: number;
  receptionist_hangup_text_enabled: number;
  receptionist_hangup_text: string;
  after_hours_appointments: number;
  after_hours_greeting: string;
  after_hours_confirmation: string;
  after_hours_alternative: string;
  seo_business_type: string;
  address: string;
  pricing_mode: 'off' | 'from' | 'exact';
  pricing_rules: string;
  price_max_age_days: number;
  created_at: string;
}

export interface Contact {
  id: string;
  business_id: string;
  name: string;
  phone: string | null;
  email: string | null;
  facebook_id?: string | null;
  instagram_id?: string | null;
  source?: string | null;
  last_contact_at?: string | null;
  opted_out_at?: string | null;
}

export interface Conversation {
  id: string;
  business_id: string;
  contact_id: string;
  channel: Channel;
  status: 'open' | 'closed';
  visitor_token: string | null;
  page_url: string | null;
  unread_count: number;
  last_message_at: string;
  created_at: string;
  /** For Facebook/Instagram conversations: the connected Page or account the customer messaged. */
  connection_id?: string | null;
  /** 1: someone paused the AI assistant here. */
  assistant_paused?: number;
}

export interface Message {
  id: string;
  conversation_id: string;
  direction: 'in' | 'out';
  channel: Channel;
  body: string;
  author_id: string | null;
  automated: number;
  kind: MessageKind;
  recording_sid: string | null;
  duration: number | null;
  external_id: string | null;
  created_at: string;
  media_id?: string | null;
}

export type Provider = 'google' | 'facebook' | 'instagram';

export interface Connection {
  id: string;
  business_id: string;
  provider: Provider;
  external_id: string;
  name: string;
  access_token: string;
  refresh_token: string | null;
  token_expires_at: string | null;
  meta: string;
  last_synced_at: string | null;
  last_error: string | null;
  created_at: string;
}

export interface Review {
  id: string;
  business_id: string;
  connection_id: string;
  external_id: string;
  author_name: string;
  author_photo: string | null;
  rating: number;
  comment: string | null;
  reply: string | null;
  reply_updated_at: string | null;
  review_created_at: string;
  review_updated_at: string;
  seen: number;
  ai_draft?: string | null;
  auto_replied?: number;
  reply_error?: string | null;
  created_at: string;
}

/** quote and callback: requests sent from the website widget's menu. booking and enquiry: website forms (leads.ts). */
export type MessageKind = 'text' | 'call' | 'voicemail' | 'quote' | 'callback' | 'booking' | 'enquiry';

export interface Call {
  id: string;
  business_id: string;
  conversation_id: string;
  call_sid: string;
  status: 'ringing' | 'answered' | 'missed';
  has_voicemail: number;
  ended: number;
  duration: number | null;
  message_id: string | null;
  ai_handled: number;
  ai_outcome: string | null;
  created_at: string;
}

export interface SavedReply {
  id: string;
  business_id: string;
  title: string;
  body: string;
  created_at: string;
}

export const now = () => new Date().toISOString();
export const newId = () => crypto.randomUUID();

export function get<T>(sql: string, ...params: (string | number | null)[]): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined;
}

export function all<T>(sql: string, ...params: (string | number | null)[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}

export function run(sql: string, ...params: (string | number | null)[]) {
  return db.prepare(sql).run(...params);
}

export interface MessageOptions {
  authorId?: string | null;
  automated?: boolean;
  /** Written by the AI assistant (stored as automated = 2). */
  assistant?: boolean;
  kind?: MessageKind;
  recordingSid?: string | null;
  duration?: number | null;
  externalId?: string | null;
  /** An incoming line that shouldn't count as unread or reopen the conversation (a call still ringing). */
  quiet?: boolean;
  /** A photo with the message (media table). */
  mediaId?: string | null;
}

export function insertMessage(
  conversation: Conversation,
  direction: 'in' | 'out',
  channel: Channel,
  body: string,
  { authorId = null, automated = false, assistant = false, kind = 'text', recordingSid = null, duration = null, externalId = null, quiet = false, mediaId = null }: MessageOptions = {},
): Message {
  const message: Message = {
    id: newId(),
    conversation_id: conversation.id,
    direction,
    channel,
    body,
    author_id: authorId,
    automated: assistant ? 2 : automated ? 1 : 0,
    kind,
    recording_sid: recordingSid,
    duration,
    external_id: externalId,
    created_at: now(),
    media_id: mediaId,
  };
  run(
    `INSERT INTO messages (id, conversation_id, direction, channel, body, author_id, automated, kind, recording_sid, duration, external_id, created_at, media_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    message.id, message.conversation_id, direction, channel, body, authorId, message.automated, kind, recordingSid, duration, externalId, message.created_at, mediaId,
  );
  // A customer message reopens the conversation and counts as unread; a staff reply clears unread.
  // Automated replies (away messages) leave unread alone so the team still sees the chat needs an answer.
  if (direction === 'in' && quiet) {
    run('UPDATE conversations SET last_message_at = ? WHERE id = ?', message.created_at, conversation.id);
  } else if (direction === 'in') {
    run(
      "UPDATE conversations SET last_message_at = ?, status = 'open', unread_count = unread_count + 1 WHERE id = ?",
      message.created_at, conversation.id,
    );
  } else if (automated) {
    run('UPDATE conversations SET last_message_at = ? WHERE id = ?', message.created_at, conversation.id);
  } else {
    run('UPDATE conversations SET last_message_at = ?, unread_count = 0 WHERE id = ?', message.created_at, conversation.id);
  }
  return message;
}

/** Finds a contact by phone or email within a business, creating one if none matches. */
export function upsertContact(businessId: string, name: string, phone: string | null, email: string | null): Contact {
  const existing =
    (phone && get<Contact>('SELECT * FROM contacts WHERE business_id = ? AND phone = ?', businessId, phone)) ||
    (email && get<Contact>('SELECT * FROM contacts WHERE business_id = ? AND email = ?', businessId, email)) ||
    undefined;
  if (existing) {
    run(
      'UPDATE contacts SET name = ?, phone = COALESCE(?, phone), email = COALESCE(?, email) WHERE id = ?',
      name || existing.name, phone, email, existing.id,
    );
    return get<Contact>('SELECT * FROM contacts WHERE id = ?', existing.id)!;
  }
  const contact: Contact = { id: newId(), business_id: businessId, name, phone, email };
  run(
    'INSERT INTO contacts (id, business_id, name, phone, email, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    contact.id, businessId, name, phone, email, now(),
  );
  return contact;
}

/** Normalizes a typed phone number to E.164 (e.g. +61400123456), or null if it can't be. */
export function normalizePhone(input: string | undefined | null): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;
  let e164: string;
  if (trimmed.startsWith('+')) {
    e164 = '+' + digits;
  } else if (trimmed.startsWith('00')) {
    e164 = '+' + digits.slice(2);
  } else {
    const cc = process.env.DEFAULT_COUNTRY_CODE;
    if (!cc) return null;
    e164 = cc.replace(/[^\d+]/g, '') + digits.replace(/^0+/, '');
  }
  return /^\+\d{8,15}$/.test(e164) ? e164 : null;
}

/**
 * Whether texts can reach this number. Australian landlines and 13/1300/1800 numbers can't get
 * SMS (only +614 mobiles can); numbers from other countries are left to Twilio.
 */
export const canText = (phone: string | null | undefined) => Boolean(phone && (!phone.startsWith('+61') || phone.startsWith('+614')));

// ---------- Tags ----------
// Internal, colour-coded labels on conversations. Never shown to customers.

db.exec(`
  CREATE TABLE IF NOT EXISTS tags (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS tags_business_name ON tags(business_id, name COLLATE NOCASE);

  CREATE TABLE IF NOT EXISTS conversation_tags (
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (conversation_id, tag_id)
  );
  CREATE INDEX IF NOT EXISTS conversation_tags_tag ON conversation_tags(tag_id);
`);
// Set once a business has had the starter tags, so deleted ones don't come back.
addColumn('businesses', 'tags_seeded', 'INTEGER NOT NULL DEFAULT 0');

export interface Tag {
  id: string;
  business_id: string;
  name: string;
  color: string;
  created_at: string;
}

const STARTER_TAGS = [
  ['New quote', '#2563eb'],
  ['Waiting on parts', '#ea580c'],
  ['Ready for pickup', '#16a34a'],
  ['VIP', '#9333ea'],
  ['Follow up', '#dc2626'],
] as const;

/** Gives a business the starter tags, once. */
export function seedTags(businessId: string) {
  const claimed = db.prepare('UPDATE businesses SET tags_seeded = 1 WHERE id = ? AND tags_seeded = 0').run(businessId);
  if (!claimed.changes) return;
  for (const [name, color] of STARTER_TAGS) {
    run('INSERT OR IGNORE INTO tags (id, business_id, name, color, created_at) VALUES (?, ?, ?, ?, ?)', newId(), businessId, name, color, now());
  }
}
for (const b of all<{ id: string }>('SELECT id FROM businesses WHERE tags_seeded = 0')) seedTags(b.id);

// ---------- AI assistant ----------
// FAQs the assistant answers from, and when it may answer customers on its own (assistant.ts).

db.exec(`
  CREATE TABLE IF NOT EXISTS faqs (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS faqs_business ON faqs(business_id, created_at);
`);
// 'off' | 'always' | 'after_hours' | 'no_reply' (only if nobody has replied within a couple of minutes).
addColumn('businesses', 'assistant_mode', "TEXT NOT NULL DEFAULT 'off'");
addColumn(
  'businesses',
  'assistant_handoff',
  "TEXT NOT NULL DEFAULT 'Thanks for your question! We''ll get back to you ASAP with an answer.'",
);
// The first wording; businesses that never changed it get the new one.
run(
  "UPDATE businesses SET assistant_handoff = 'Thanks for your question! We''ll get back to you ASAP with an answer.' WHERE assistant_handoff = 'Thanks for your message! A team member will get back to you shortly.'",
);
// Set when staff reply in a conversation (or pause it), so the assistant never talks over them.
addColumn('conversations', 'assistant_paused', 'INTEGER NOT NULL DEFAULT 0');
// Staff replies used to pause the assistant for 30 minutes (2); now only the 🤖 button pauses it.
run('UPDATE conversations SET assistant_paused = 0 WHERE assistant_paused = 2');

// ---------- AI receptionist: callers who hang up, and unanswered messages ----------
// A caller who hangs up on the AI (without a booking, message or transfer) gets a text back, and the
// conversation is tagged for a call-back.
addColumn('businesses', 'receptionist_hangup_text_enabled', 'INTEGER NOT NULL DEFAULT 1');
addColumn(
  'businesses',
  'receptionist_hangup_text',
  "TEXT NOT NULL DEFAULT 'Hi, thanks for calling {business}! Sorry we didn''t get to help on the phone. Reply here with what you need, or we''ll call you back shortly.'",
);
// Callers who'd rather talk to a person are told up front how to get one (only if the greeting is still the original).
run(
  "UPDATE businesses SET receptionist_greeting = 'Hi, thanks for calling {business}. I''m the virtual assistant. How can I help? If you''d rather talk to the team, just say so.' WHERE receptionist_greeting = 'Hi, thanks for calling {business}. I''m the virtual assistant. How can I help?'",
);
// When the team was last reminded about a customer message still waiting for a reply (nudges.ts).
addColumn('conversations', 'waiting_nudged_at', 'TEXT');

// ---------- After-hours appointments (afterHours.ts) ----------
addColumn('businesses', 'after_hours_appointments', 'INTEGER NOT NULL DEFAULT 0');
addColumn('businesses', 'after_hours_greeting', "TEXT NOT NULL DEFAULT 'Thanks for contacting {business}. We''re closed right now ({hours}). After-hours repairs are available strictly by appointment. Would you like to leave your details for a callback to arrange one?'");
addColumn('businesses', 'after_hours_confirmation', "TEXT NOT NULL DEFAULT 'Thanks {name}. We''ll call you on {number} to confirm an appointment time and price. Please don''t come to the shop until your appointment is confirmed.'");
addColumn('businesses', 'after_hours_alternative', "TEXT NOT NULL DEFAULT ''");

// ---------- SEO (seo.ts) ----------
db.exec(`
  -- Website checks: one row per check of one page, with every result and the to-do list.
  CREATE TABLE IF NOT EXISTS seo_audits (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    score INTEGER NOT NULL,
    result TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS seo_audits_business ON seo_audits(business_id, created_at);
  -- Google Search Console: its own sign-in (read only), separate from Business Profile.
  CREATE TABLE IF NOT EXISTS search_console_links (
    business_id TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
    access_token TEXT NOT NULL,
    refresh_token TEXT NOT NULL,
    token_expires_at TEXT NOT NULL,
    site_url TEXT,
    last_error TEXT,
    connected_at TEXT NOT NULL
  );
`);
// Add the business details Google reads (schema.org JSON-LD) to the website through the chat widget.
addColumn('businesses', 'seo_schema_inject', 'INTEGER NOT NULL DEFAULT 0');
addColumn('businesses', 'seo_business_type', "TEXT NOT NULL DEFAULT 'LocalBusiness'");

// ---------- One-off data fixes ----------
// Each runs once (recorded in data_fixes), after a backup copy of the database is saved next to it.

db.exec('CREATE TABLE IF NOT EXISTS data_fixes (name TEXT PRIMARY KEY, ran_at TEXT NOT NULL)');

function dataFix(name: string, fix: () => void) {
  if (get('SELECT 1 FROM data_fixes WHERE name = ?', name)) return;
  if (file !== ':memory:') {
    const backup = path.join(path.dirname(file), `backup-before-${name}-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
    db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
    console.log(`Saved a database backup to ${backup}`);
  }
  fix();
  run('INSERT INTO data_fixes (name, ran_at) VALUES (?, ?)', name, now());
}

/** Conversations whose newest message is a call someone answered, minus any tagged "Needs reply". */
export const ANSWERED_CALL_CONVERSATIONS = `
  SELECT c.id FROM conversations c
   WHERE (SELECT m.kind || '|' || m.body FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) LIKE 'call|Answered call%'
     AND NOT EXISTS (SELECT 1 FROM conversation_tags ct JOIN tags t ON t.id = ct.tag_id WHERE ct.conversation_id = c.id AND t.name = 'Needs reply' COLLATE NOCASE)`;

// Answered calls used to count as unread. Clear that where every unread message is an answered
// call (so an unread text or voicemail stays unread). Nothing is deleted.
dataFix('answered-calls-read', () => {
  const rows = all<{ id: string; unread_count: number }>(
    `SELECT c.id, c.unread_count FROM conversations c WHERE c.unread_count > 0
       AND NOT EXISTS (SELECT 1 FROM conversation_tags ct JOIN tags t ON t.id = ct.tag_id WHERE ct.conversation_id = c.id AND t.name = 'Needs reply' COLLATE NOCASE)`,
  );
  let cleared = 0;
  for (const c of rows) {
    const unread = all<{ kind: string; body: string }>(
      "SELECT kind, body FROM messages WHERE conversation_id = ? AND direction = 'in' ORDER BY created_at DESC LIMIT ?",
      c.id, c.unread_count,
    );
    if (unread.length && unread.every((m) => m.kind === 'call' && m.body.startsWith('Answered call'))) {
      run('UPDATE conversations SET unread_count = 0 WHERE id = ?', c.id);
      cleared++;
    }
  }
  console.log(`Marked ${cleared} answered-call conversation(s) as read`);
});

export interface Faq {
  id: string;
  business_id: string;
  question: string;
  answer: string;
  created_at: string;
}
