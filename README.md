# Table mode (projector board)

A projector board for in-person games with real cards and pieces around a table, for 3 to 6 players. It is a standalone project, separate from the online game (the Sakura fork): it shares no code with it and needs no server, login, database or internet. It runs from one offline HTML file, `dist/catan-table.html`.

## Use it

- **Any computer:** open `dist/catan-table.html` in Chrome, Edge or Chromium (double-click it, or download it from GitHub).
- **Raspberry Pi (no PC):** see [Raspberry Pi](#raspberry-pi) below.

## How a game works

- **Setup:** 3-6 players in turn order, each with a physical piece colour (red, blue, white, orange, green, brown). 3-4 players get the standard board (19 hexes, 9 harbors); 5-6 players get the 5-6 player board (30 hexes, 2 deserts, 28 number tokens, 11 harbors). The size can be overridden.
- **Board:** terrain and number tokens are shuffled and re-dealt until no 6 and 8 are adjacent. Harbors are spaced evenly around the coast with shuffled types. "Reshuffle board" deals a new board until the first roll. The robber starts on a desert.
- **Rolls:** Space rolls two dice on screen. For real dice, type the total and press Enter, or use the 2-12 buttons. Each roll is credited to the next player in turn order; arrow keys move that pointer. Ctrl+Z undoes the last roll.
- **Highlight:** hexes with the rolled number glow; the rest dim for 12 seconds. A hex under the robber shows BLOCKED and produces nothing.
- **7:** nothing is produced; the screen reminds players that anyone with more than 7 cards discards half, and the next hex click moves the robber. Robber mode (R) moves it at any time.
- **Pieces (optional, P):** click a corner to place the selected player's settlement, again for a city, again to remove. Keys 1-6 pick the player. With pieces tracked, each roll lists what every player receives (1 per settlement, 2 per city).
- **Log (L):** every roll and what it produced, plus per-player totals received and spent. Settlements and cities placed after the first roll count as spending; roads and development cards are logged with buttons in the log. Placements before the first roll are the free starting setup.
- **Display:** the controls hide after 3 seconds without mouse movement, so the projector shows only the map. "Projector window" opens a map-only mirror (`?view=projector`) for a second screen on the same computer and browser. `[` and `]` resize the board, O rotates it 90 degrees, H hides the dice and roll overlays, F toggles full screen. View settings are saved per window.
- **Saved game:** the game is kept in the browser's storage for that file, so closing the window or rebooting resumes it. "New game" starts over.

### Not enforced (players handle it at the table)

Building costs and hand sizes, the distance rule, bank shortages, starting resources, trading, development cards, Longest Road / Largest Army, victory points and the 5-6 player Special Build Phase.

### Differences from the printed rules

The rulebook lays number tokens in a fixed spiral; here they are shuffled with 6s and 8s kept apart. Harbors are evenly spaced rather than copied from the printed frame. Production ignores the bank-shortage rule because the bank is physical.

## Raspberry Pi

Runs on a Raspberry Pi 4 or newer with Raspberry Pi OS **with desktop** (Bookworm or Trixie) and Chromium. Connect the projector to HDMI and use a keyboard and/or mouse (wireless works best at the table).

On the Pi, open a terminal and run:

```bash
curl -fsSLO https://raw.githubusercontent.com/tyagitipu-sudo/catan-table-mode/main/pi/install-kiosk.sh
bash install-kiosk.sh
```

These download links only work while this repo is public. For a private repo, either:

- create a GitHub token that can read this repo (Settings → Developer settings → Fine-grained tokens, "Contents: read") and run
  ```bash
  export GITHUB_TOKEN=github_pat_...
  curl -fsSL -H "Authorization: Bearer $GITHUB_TOKEN" -H "Accept: application/vnd.github.raw" \
      https://api.github.com/repos/tyagitipu-sudo/catan-table-mode/contents/pi/install-kiosk.sh -o install-kiosk.sh
  bash install-kiosk.sh
  ```
- or copy `pi/install-kiosk.sh` and `dist/catan-table.html` to a USB stick and run `bash install-kiosk.sh /media/$USER/USB/catan-table.html`.

The installer:

1. Downloads `catan-table.html` into `~/catan-table/`, or copies a file you pass, for example from a USB stick: `bash install-kiosk.sh /media/$USER/USB/catan-table.html`.
2. Writes `~/catan-table/start.sh`, which opens the board in Chromium kiosk mode (full screen, no browser bars).
3. Adds a "Catan Table" desktop shortcut.
4. Opens the board automatically at login (labwc on current Raspberry Pi OS; Wayfire and the older X11 desktop are handled too).
5. Turns off screen blanking with `raspi-config` so the projector doesn't go dark mid-game (asks for your password).

Options: `--no-autostart` (shortcut only) and `--uninstall` (remove the autostart entry). Re-run it to update the board file. Alt+F4 closes the kiosk window.

The board is plain SVG with no blur filters, the highlight pulse stops after a few cycles, and the board isn't redrawn while the dice spin, to keep it smooth on a Pi.

## Develop

```bash
npm install
npm test            # rules tests (board generation, production, log)
npm run typecheck
npm run build       # writes dist/catan-table.html
```

Commit `dist/catan-table.html` after changes: the Pi installer downloads it from `main`.

Layout:

- `src/model.ts`: pure rules (board generation, production, robber, log); tested by `src/model.test.ts`.
- `src/TableApp.tsx`: the React page (SVG board, controls, log).
- `src/main.tsx`: entry point; reads `?view=projector`.
- `scripts/build.js`: bundles with esbuild and inlines React, images, sounds and a Tailwind build into one HTML file.
- `assets/`: tile images and the dice and robber sounds.
- `pi/install-kiosk.sh`: Raspberry Pi installer.

## Credits

- Terrain tiles: [Kenney Hexagon Pack](https://kenney.nl/assets/hexagon-pack) (CC0 1.0), recoloured, with resource icons from [Twemoji](https://github.com/twitter/twemoji) by Twitter, Inc. and contributors (CC BY 4.0).
- Sounds: [earshot](https://github.com/Leonxlnx/earshot) by Leon Lin (MIT), rendered from CC0 recordings.
