# Working on ChatBird

- The rules in `AGENTS.md` apply to every AI tool, Claude included (Khalil also uses Antigravity):
  never edit or deploy in the live server folder `/opt/chatdesk`, work on your own branch, never
  change `main` without the owner saying "merge".
- Read `docs/HANDOFF.md` first (notes from whichever tool worked last) and honour that work; add
  an entry there before stopping, even mid-task.

- Read `docs/PROGRESS.md` before starting: it says where the project is up to, how things are run,
  and what's next.
- At the end of a session (or when the owner asks), update `docs/PROGRESS.md`: tick finished
  roadmap items, add new decisions with the date, move done ideas out of the parking lot, and
  change "Last updated". Keep it short; never put passwords, keys or tokens in it.
- The Mayfield Phone Repair server runs `main`, the tested version (v1.0 = commit `2d023d1`). Work on another branch; only change `main` when the owner says “merge”. Don't change what
  it runs without the owner saying so.
