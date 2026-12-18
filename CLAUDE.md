# Catan 6-player project: context for Claude

Use this to continue the work on this machine. Private game for friends, not a public release.

## Two separate things (keep them separate, never merge)
1. **Online game** (play over the internet): https://github.com/tyagitipu-sudo/sakura
   - Fork of Dimi20cen/sakura (AGPLv3). Go backend + MongoDB + Next.js/PixiJS UI in `ui/`.
   - Has 5-6 player board/bank/dev deck, lobby colour picker, official Catan terms, rematch, "?" wildcard trade cards, new sounds, Kenney tiles + Twemoji icons (credits page).
   - Runs on the owner's Windows PC in `D:\Catan` (`Start Catan.cmd` pulls latest and starts; `Play Online.cmd` opens a free Cloudflare quick-tunnel link so friends join in a browser with no install).
   - Repo rule (AGENTS.md): update docs (GAME_RULES_SPEC.md, RULEBOOK_PARITY.md) with every change.
2. **Projector table mode** (in-person play): https://github.com/tyagitipu-sudo/catan-table-mode (public)
   - Projector over the table shows only the map; real cards and pieces. Software dice or type in a real roll; producing hexes light up; 7 reminds discard + robber move. Optional piece tracking and a log of what each player got/spent. 3-6 players, 30-hex board for 5-6.
   - React + esbuild into one offline file `dist/catan-table.html`. `npm test`, `npm run typecheck`, `npm run build`. Logic in `src/model.ts`.
   - Keys: Space roll, number + Enter for a real roll, L log, F full screen, `[` `]` resize board.

## Current step: install table mode on the Raspberry Pi 4 (8 GB)
- Reachable via Raspberry Pi Connect; SSH is on.
- On the Pi (terminal or Pi Connect remote shell):
  ```
  curl -fsSLO https://raw.githubusercontent.com/tyagitipu-sudo/catan-table-mode/main/pi/install-kiosk.sh && bash install-kiosk.sh
  ```
  Then reboot (or double-click "Catan Table" on the desktop). It opens full screen at every boot; Alt+F4 closes it.
- Not yet tested on a real Pi. If it fails, read the output and fix `pi/install-kiosk.sh` in the repo.
- Never ask for or store the Pi password in chat; use SSH keys.

## Ideas for later (not started)
- Control the table board from a phone.
- Webcam tracking of pieces; played Knight cards carry a hidden marker (row of 7 diamonds) a camera can read.

## Physical bits (done)
- 3D-printable settlement/city/road STLs and new retro card print sheets (54 x 80 mm, double-sided A4, rounded corners) were made; files live with the owner.
