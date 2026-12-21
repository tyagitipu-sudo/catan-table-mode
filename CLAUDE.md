# Catan 6-player project: context for Claude

Use this to continue the work on this machine. Private game for friends, not a public release.

## Two separate things (keep them separate, never merge)
1. **Online game** (play over the internet): https://github.com/tyagitipu-sudo/sakura
   - Fork of Dimi20cen/sakura (AGPLv3). Go backend + MongoDB + Next.js/PixiJS UI in `ui/`.
   - Has 5-6 player board/bank/dev deck, lobby colour picker, official Catan terms, rematch, "?" wildcard trade cards, new sounds, Kenney tiles + Twemoji icons (credits page).
   - Runs on the owner's Windows PC in `D:\Catan` (`Start Catan.cmd` pulls latest and starts; `Play Online.cmd` opens a free Cloudflare quick-tunnel link so friends join in a browser with no install).
   - Repo rule (AGENTS.md): update docs (GAME_RULES_SPEC.md, RULEBOOK_PARITY.md) with every change.
2. **Projector table mode** (in-person play): https://github.com/tyagitipu-sudo/catan-table-mode (public)
   - Projector over the table shows only the map; real cards and pieces. Keyboard only (wireless keyboard on the Pi), no camera: the camera vision pipeline was removed on 2026-12-20 by the owner's decision.
   - Software dice (tumbling animation + sound) or type in a real roll; producing hexes pulse; a 7 shows a warning and goes straight into robber mode, where the robber's new hex is typed as resource letter + number (W grain, L lumber, B brick, S wool, O ore, D desert; e.g. W6). Two matching hexes flash 1/2 to pick. The robber hex never lights or produces. Optional mouse piece tracking and a log. 3-6 players, 30-hex board for 5-6.
   - React + esbuild into one offline file `dist/catan-table.html`. `npm test`, `npm run typecheck`, `npm run build`. Logic in `src/model.ts`.
   - Keys: Space roll, number + Enter real roll, S placement-order roll before the first roll (ties re-roll, winner places and rolls first), U undo (last 2 changes of any kind), R robber, N new board, M map size, P player count (N/M/P need a 2nd press mid-game), L log (with dice stats), D dice stats on the board, F full screen, `[` `]` resize, O rotate, ? help. Full list in `keyboard-table/README.md`.
   - `keyboard-table/` is a ready-to-copy folder for a friend's Pi (built HTML + `install.sh`); the build refreshes it, commit it with `dist/`.

## Raspberry Pi 4 (8 GB): installed
- Raspberry Pi OS with desktop, Debian 13 (Trixie), 64-bit, booting from a USB SSD; labwc desktop. Reachable via Raspberry Pi Connect and SSH (key login from the dev PC).
- `pi/install-kiosk.sh` is tested on this Pi and works. Chromium is not preinstalled on a fresh image: run `sudo apt install chromium` first.
  Board opens full screen at login; "Catan Table" desktop shortcut; Alt+F4 closes it; screen blanking is off.
- The Pi has a clone at `~/catan-table-mode` with an SSH remote; its key (`~/.ssh/id_ed25519`) is on the owner's GitHub account, so it can push too.
  `~/catan-sync.sh` fetches `origin/main`, resets the clone to it and copies `dist/catan-table.html` to `~/catan-table/`. Press F5 on the board afterwards.
- Never ask for or store the Pi password in chat; use SSH keys.

## Workflow
- Main editing happens in the dev PC (Windows) clone. Rebuild and commit `dist/catan-table.html` with every change, then run `~/catan-sync.sh` on the Pi (over SSH).
- `catan-sync.sh` hard-resets the Pi clone to `origin/main`: push anything made on the Pi before syncing, or it is lost.

## Ideas for later (not started)
- Control the table board from a phone.

## Physical bits (done)
- 3D-printable settlement/city/road STLs and new retro card print sheets (54 x 80 mm, double-sided A4, rounded corners) were made; files live with the owner.
