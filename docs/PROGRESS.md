# ChatBird progress notes

The one place to see where ChatBird is up to. Keep it short and current: update it at the end of
every working session (Claude does this when asked, see CLAUDE.md). The printable folder version is
made from the same information.

Last updated: 25 Dec 2026

## Where things stand

- **ChatBird v1.6** runs Mayfield Phone Repair (Birdeye cancelled). v1.0 = commit `2d023d1`; v1.1 (who's calling, bookings with reminders) merged to `main` on 14 Nov 2026; v1.2 (SEO page) on 16 Nov 2026; v1.3 (AI receptionist fixes) on 18 Nov 2026; v1.4 (hang-up follow-ups, waiting reminders, landlines) on 2 Dec 2026; v1.5 (after-hours appointments) on 8 Dec 2026; v1.6 (Google/Facebook review QR codes, Google sign-in fix, website check fixes) on 25 Dec 2026.
- **Branches:** `main` is the tested version Mayfield runs. New work happens on other branches and only reaches `main` when the owner says “merge”.
- **Live server:** Hostinger VPS, folder `/opt/chatdesk`, address https://chatdesk.31-97-66-240.sslip.io
- **Mayfield stays on v1.0** while ChatBird is made into a product. Only update it after a new
  version has been tested on staging.
- **Next big goal:** sell ChatBird to other businesses (see Roadmap).

## How to…

| Task | What to do |
|---|---|
| Update the live server | Hostinger → VPS → Browser terminal: `cd /opt/chatdesk && bash deploy/install.sh && git log --oneline -1` |
| See backups | ChatBird → Integrations → Backups (nightly, 14 kept, emailed every Monday) |
| ChatBird is down | Calls still ring your mobile (Twilio “Primary handler fails” → TwiML Bin “Ring mobile”). UptimeRobot emails you. Restart: `cd /opt/chatdesk/deploy && docker compose restart app` |
| Turn the AI receptionist off | Settings → AI phone receptionist → Off (instant) |
| Start a new Claude session | Say: “Read docs/PROGRESS.md first, then …” |
| Start an Antigravity task | Open your own copy of the project (not the server) and say: “Follow AGENTS.md, read docs/HANDOFF.md, work on branch antigravity/<task>.” |
| Switch AI tools mid-task | Ask the current tool to “write the handoff note and push”, then tell the next one: “Read docs/HANDOFF.md and continue.” |

## Accounts (names only, never passwords or keys here)

| Service | Used for | Where |
|---|---|---|
| Hostinger | VPS that runs ChatBird | hpanel.hostinger.com |
| GitHub | The code (mayfieldcellphone/ChatDesk) | github.com |
| Twilio | AU number 0485 002 786, calls and texts | console.twilio.com |
| Anthropic | AI (assistant, receptionist, captions) | console.anthropic.com |
| OpenAI | Voicemail transcripts | platform.openai.com |
| Google Cloud | Business Profile API (reviews, posts, listings) | console.cloud.google.com |
| Meta for Developers | App “ChatBird” (Messenger, Instagram, posting) | developers.facebook.com |
| UptimeRobot | Down alerts by email | uptimerobot.com |
| Gmail SMTP | ChatBird’s emails | Google account |

## Added in v1.1 (14 Nov 2026, on main)

- **Who's calling:** phone notification as a ChatBird call rings your mobile, and “ChatBird call
  from Sarah, 0412…” when you answer (Settings → Phone calls, on by default). Australian networks
  often show ChatBird's number instead of the caller's.
- **Bookings with reminders:** new Bookings page. Website and AI receptionist bookings get a real
  date and time; 📅 Booking adds one in a conversation. Texts the evening before and 2 hours before;
  reply C confirms, R tags Needs reply. Mark Arrived / No-show; a no-show can get a “want to rebook?”
  text. No-show rate on the Bookings page.
## Added in v1.2 (16 Nov 2026, on main)

- **SEO page:** Google Profile score (description, categories, services, photos, posts, reviews,
  replies) with “Fix in…” buttons; Profile insights (views on Search and Maps, calls, website clicks,
  directions, what people searched); Google Search Console (clicks, searches, “close to the top”
  searches, top pages); Website check (reads a page, Google speed test, AI to-do list with
  ready-to-paste titles and text); business details for Google (schema) added through the chat widget.
- **Google Cloud is ready** (16 Nov 2026, project ChatDesk): both APIs on, `webmasters.readonly` scope added.
  Search Console: use the verified URL-prefix property `https://mayfieldphonerepair.com.au/` (the Domain
  property isn't verified; ChatBird skips it).

## Added in v1.6 (25 Dec 2026, on main)

- **Google sign-in with several shops:** a Google account that manages Mayfield and Superior Phone Fix
  Service no longer fails to connect because one shop is set up in the other ChatBird business; that
  shop is skipped and the rest connect.
- **Report:** new Follow-ups section (hang-ups and follow-up rate, after-hours requests, reminders).
- **Review QR codes for Google or Facebook:** each code goes to Google, Facebook, or a page where the
  customer chooses (with counts of which they pick). Printed cards say which.
- **Website check:** knows the ChatBird number and owner's mobile are correct; AI notes aren't treated
  as rules for the website (it had suggested removing the SMS number and the prices).
- **Website (repo gemini-website-, merged to its main 25 Dec 2026, deploys automatically):** local H1, WhatsApp quote button,
  live Google rating and real reviews from ChatBird instead of typed numbers and written testimonials.

## Added in v1.5 (8 Dec 2026, on main)

- **After-hours appointments** (approved 8 Dec 2026; Settings → After-hours appointments, off until
  turned on): outside opening hours, chat, texts and the AI receptionist offer repairs strictly by
  appointment. Greeting and confirmation are sent word for word; the AI collects name, mobile, model,
  problem, suburb, preferred time (photo if they can); the conversation is tagged
  after-hours-appointment and Khalil is notified at once. No prices, no times promised, no walk-ins.
  Callers get the confirmation by text with a request for a photo. Needs Office hours on; calls need
  the AI receptionist on after hours.

## Added in v1.4 (2 Dec 2026, on main)

- **Callers who hang up on the AI receptionist** (Nov report: 227 of 307 calls went to the AI, and
  many people hang up on an AI): the call shows "caller hung up", the conversation is tagged Call back,
  you get a notification, and they get a text ("Sorry we didn't get to help… reply here or we'll call
  you back"; on/off and wording in AI receptionist settings). Not sent after goodbye, booking, message
  or transfer, or to landlines, opted-out customers, or twice in an hour.
- **Easier to reach a person:** the default greeting now ends "If you'd rather talk to the team, just
  say so", and the AI puts them through straight away without questions.
- **Waiting reminders:** a notification when a customer's message has waited 2 hours for a reply
  (opening hours only; "ok"/"thanks" don't count). Nov report: 23 of 144 messages (16%) were never answered.
- **Report script:** deploy/report.cjs (counts only). Server logs no longer call a hang-up an error.

- **Landline callers:** Text is no longer offered for landline numbers (they can't get SMS); the
  conversation says to call back or add their mobile. Missed-call texts and other automatic texts
  skip landlines instead of failing.

## Added in v1.3 (18 Nov 2026, on main)

- **AI receptionist calls now show up:** a first-time caller's call used to land in Closed with nothing
  unread. Now it's in Open, unread, with a phone notification.
- **Smoother AI voice:** replies are sent in whole phrases instead of word by word, and the space
  between two parts of a reply is no longer lost.

## What ChatBird does (v1.0)

- **Inbox:** website chat, texts (with photos), Messenger, Instagram, email, calls and voicemails in
  one place. Tags, saved replies, contact card, AI reply suggestions, lead source on every
  conversation, Repair done button.
- **Phone:** rings your mobile first, voicemail with transcript, missed-call text, AI phone
  receptionist (bookings, call-backs, transfers, holiday hours), fallback to mobile if ChatBird is down.
- **AI assistant:** answers website chat and texts from your FAQs and notes, hands over when unsure.
- **Reviews:** Google reviews synced, AI replies (auto for 4–5★), low-star alerts, review requests
  (button, Repair done, automatic), QR codes for the shop, reviews widget for the website, share good
  reviews to Facebook and Instagram.
- **Marketing:** customer lists (phone backups, Birdeye, RepairBill, Excel), text and email
  campaigns with STOP handling, social posts with poster maker, Auto posts for weeks or months.
- **Listings:** one place for hours, holiday hours, phone, website and description, sent to Google,
  Facebook, the website and ChatBird; checklist for other sites.
- **Reports:** conversations by source, how website visitors found you, response times, calls,
  reviews and requests, QR scans, CSV export, weekly email.
- **Safety:** nightly backups (emailed weekly), health check, opt-outs respected everywhere.

## Roadmap: selling ChatBird

Tick boxes as you go. Dates are targets, not promises.

### Phase 1: business set-up (weeks 1–2)
- [ ] Check the name “ChatBird” on IP Australia and pick a domain
- [ ] Company or ABN, business bank account
- [ ] Stripe account (AUD)
- [ ] Start Meta app review and business verification (takes 2–6 weeks)
- [ ] Start Google OAuth verification for Business Profile (takes 2–6 weeks)
- [ ] Terms of service and privacy policy

### Phase 2: product (weeks 2–6), new server, Mayfield untouched
- [ ] New server for ChatBird Cloud, plus a staging copy for testing
- [ ] Self sign-up and setup wizard
- [ ] Billing: plans, free trial, usage limits (texts, AI minutes, users)
- [ ] Phone numbers inside the app (Twilio sub-account per customer, AU regulatory bundle)
- [ ] Admin console (customers, usage, costs, log in as for support)
- [ ] Help pages and onboarding emails
- [ ] Update `ws` and `body-parser` packages (security fixes)

### Phase 3: pilot (weeks 6–10)
- [ ] 5–10 founding businesses (40% off for life for a testimonial)
- [ ] Fix what they find, write the Mayfield case study with real numbers

### Phase 4: launch
- [ ] Marketing website with live chat and a number to call the AI receptionist
- [ ] RepairBill partnership or referral deal
- [ ] Google Ads on “Birdeye alternative”, “Podium alternative Australia”
- [ ] Referral programme

## Draft pricing (AUD per month per location; check Twilio and Anthropic prices first)

| Plan | Price | Main features | Est. cost |
|---|---|---|---|
| Starter | A$49 | Inbox, widget, reviews + AI replies, review requests, QR, 100 texts | ~A$20 |
| Growth | A$99 | + AI assistant, campaigns, posts, listings, reports, 300 texts | ~A$45 |
| Pro | A$179 | + AI phone receptionist (150 min), 600 texts, unlimited users | ~A$95 |

Add-ons: extra location A$39, 1,000 texts A$90, receptionist minutes A$0.25.

## Decisions made

| Date | Decision | Why |
|---|---|---|
| 25 Dec 2026 | Rules for every AI tool in AGENTS.md (Antigravity reads GEMINI.md too) | Antigravity edits were found uncommitted on the live server; tools must work on branches and never in /opt/chatdesk |
| 8 Dec 2026 | After hours: repairs strictly by appointment, owner confirms by callback | No walk-ins or promised times after hours; greeting and confirmation are fixed text, not AI-written |
| 2 Dec 2026 | Text callers who hang up on the AI (on by default) | Many customers won't talk to an AI; a text keeps them instead of losing them |
| 18 Nov 2026 | Every AI receptionist call is marked unread and notified | The owner must see what the AI told callers |
| 16 Nov 2026 | Search Console has its own read-only sign-in | Adding a scope to the Business Profile sign-in could break reviews if Google refused it |
| 16 Nov 2026 | Website schema added by the chat widget is off by default | Some sites already have their own; the owner chooses |
| Nov 2026 | Reminders on by default; automatic no-show texts off by default | A wrong “we missed you” text to someone in the shop is worse than none |
| Oct 2026 | Build ChatBird instead of paying for Birdeye | Cost, control, AI features |
| Nov 2026 | Name and address only change in Google itself, not from Listings | Google re-verifies those |
| Nov 2026 | One codebase; Mayfield on its own server, pinned to tested versions | Selling must not disturb the shop |

## Parking lot (ideas for later)

- SEO phase B: local rank grid on Maps (paid search data, ~A$5–15/month per business), competitors, weekly SEO email
- SEO phase C: monthly content suggestions, AI visibility check

- Own domain for ChatBird (then reprint QR codes, update Meta and Google settings)
- Tickets with assignee and time-to-resolve; NPS survey; AI insights from reviews
- Public API and webhooks; white-label for agencies
