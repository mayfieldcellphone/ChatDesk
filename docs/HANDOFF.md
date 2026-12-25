# Handoff notes between AI tools

Khalil switches between AI tools (Claude Code, Antigravity, others) depending on credit and ease of
use. This file is how they pass work to each other. **Every tool reads it before starting and adds
an entry before stopping.** Newest entry first. Keep each entry short and in plain English.

Rules (also in AGENTS.md):
- Read the latest entries first. Finish or continue open work from the last tool; don't redo it,
  undo it or rewrite it unless Khalil asks. If you think earlier work is wrong, say so to Khalil
  and note it here; don't silently change it.
- Commit and push your branch often (small commits), so work survives if you stop suddenly or run
  out of credit. If you stop mid-task, still add an entry saying exactly where you stopped.
- Before stopping: add an entry using the template, commit this file on your branch and push.
- Never put passwords, keys, tokens or customer details here.

Template (copy it to the top of "Entries"):

```
### YYYY-MM-DD · Tool name · branch `name`
- Did: what changed, in a few lines.
- State: merged to main / pushed, waiting for review / unfinished (where it stopped).
- Tested: what was checked (build, lint, which feature tests).
- Next: what the next tool or Khalil should do.
- Careful: anything risky or half-done (settings to change, files not to touch).
```

## Open branches

Keep this list current: add your branch when you push it, remove it once merged or abandoned.

| Branch | Tool | What | State |
|---|---|---|---|
| `server-edits-2026-12-25` (on the server, maybe not on GitHub) | Antigravity | Uncommitted edits found in `/opt/chatdesk` (listings manager?), incl. `server/assistant.ts`, `server/db.ts` | Saved, not reviewed. Don't merge as is: review against main first |

## Entries

### 2026-12-25 · Claude Code · branch `claude/intelligent-brahmagupta-ap80q5`
- Did: v1.6 merged to main (review QR codes for Google/Facebook/choose, Google sign-in fix for two
  shops, website check fixes, report Follow-ups section). Added AGENTS.md, GEMINI.md and this file.
  Website repo `gemini-website-`: merged `claude/seo-safe-fixes` (local H1, WhatsApp button, live
  Google rating and real reviews from ChatBird); it deployed automatically.
- State: ChatBird main = v1.6, waiting for Khalil to run the update on the server. Antigravity's
  uncommitted server edits are being saved to `server-edits-2026-12-25` first.
- Tested: lint, build and feature tests for each change (see commits).
- Next: review `server-edits-2026-12-25` (Khalil to paste the file list or push it). Website:
  waiting for Khalil's answers on claims ("30-minute fixes", "No Data, No Fee", "most recommended",
  "99.8% success") and which services/brands he offers; remaining typed "4.8 / 477" on suburb and
  blog pages.
- Careful: nothing may be edited or deployed in `/opt/chatdesk` (see AGENTS.md).
