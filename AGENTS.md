# Rules for every AI coding tool working on ChatBird

These apply to Antigravity, Claude Code and any other assistant. The owner (Khalil) runs a phone
repair shop on this software: a mistake on the live server reaches real customers.

## Hand over to the next tool (docs/HANDOFF.md)

Khalil switches between tools depending on credit and ease of use, so each tool must pick up where
the last one stopped.

- **Before starting:** read `docs/HANDOFF.md` (latest entries and open branches) and
  `docs/PROGRESS.md`. Continue the previous tool's open work instead of starting over.
- **Honour earlier work:** don't redo, undo or rewrite another tool's changes unless Khalil asks.
  If something looks wrong, tell Khalil and write it in the handoff entry.
- **Build on open branches:** if the work you're asked to do continues an open branch, branch from
  it (or continue on it if Khalil says so), not from `main`.
- **Save often:** small commits, pushed regularly, so nothing is lost if you stop or run out of
  credit.
- **Before stopping (even mid-task):** add an entry to `docs/HANDOFF.md` with the template there,
  update its open-branches table, commit and push.

## The live server is off limits

- The Hostinger VPS folder `/opt/chatdesk` runs the live ChatBird for Mayfield Phone Repair. It
  only ever runs the `main` branch.
- Never edit files, switch branches, commit, build or run `deploy/install.sh` in `/opt/chatdesk`,
  and never restart its containers, unless the owner asks for that exact step. Work in your own
  copy of the repository (a clone on the owner's computer or your own workspace).
- Never touch the live database (`/data/chatdesk.db` in the container) or the backups.

## Branches

- Start from the latest `main`: run `git fetch` first; another tool may have pushed since.
- Work on your own branch named after your tool and task, e.g. `antigravity/listings-manager` or
  `claude/after-hours`. Commit there and push the branch to GitHub
  (`mayfieldcellphone/ChatDesk`).
- Never push to `main` and never merge into it. `main` changes only when the owner says "merge",
  after the work has been reviewed and tested.

## Before you push

- `npm run lint` and `npm run build` pass.
- You tested what you changed (a local run is fine; see how earlier features were tested).
- Database changes follow the pattern in `server/db.ts`: new tables with `CREATE TABLE IF NOT
  EXISTS`, new columns with `addColumn`. Never drop or rename a column or table; the live database
  must keep working when the update runs.
- No secrets in commits or docs: `.env` files, API keys, tokens and passwords stay out of git.
- Customer details (names, numbers, messages) are private: don't print or copy them anywhere.

## Notes for the owner and the next tool

- Read `docs/PROGRESS.md` before starting. When you finish, add a short line there saying what is
  on your branch and anything the owner must do (settings, keys, Google or Meta steps).
- Keep explanations for the owner in plain English: he isn't a programmer.
