# Table mode (projector board)

A projector board for in-person games with real cards and pieces around a table, for 3 to 6 players. It is a standalone project, separate from the online game (the Sakura fork): it shares no code with it and needs no server, login, database or internet. It runs from one offline HTML file, `dist/catan-table.html`.

## Use it

- **Any computer:** open `dist/catan-table.html` in Chrome, Edge or Chromium (double-click it, or download it from GitHub).
- **Raspberry Pi with a wireless keyboard:** copy the [`keyboard-table/`](keyboard-table/) folder to the Pi and run `bash install.sh` in it. That folder's README lists every key and the robber codes.
- **Raspberry Pi, installed from the internet:** see [Raspberry Pi](#raspberry-pi) below.

Everything works from a keyboard alone; a mouse is optional. There is no camera or piece recognition.

## How a game works

- **Setup:** with no saved game the board starts straight away with 4 players (Red, Blue, White, Orange). P cycles 3 → 4 → 5 → 6 players, M switches between the standard and the 5-6 player board, N deals a new shuffled board (all three ask for a second press once a game has started). G opens a setup screen for names and colours (needs a mouse). Players are 3-6 in turn order, each with a physical piece colour (red, blue, white, orange, green, brown). 3-4 players get the standard board (19 hexes, 9 harbors); 5-6 players get the 5-6 player board (30 hexes, 2 deserts, 28 number tokens, 11 harbors). The size can be overridden.
- **Board:** terrain and number tokens are shuffled and re-dealt until no 6 and 8 are adjacent. Harbors are spaced evenly around the coast with shuffled types. N deals a new board. The robber starts on a desert.
- **Who places first (S):** before the game's first roll, press S and each player rolls in turn with Space (or types a real roll + Enter). Only the dice show; nothing is produced and a 7 doesn't move the robber. If the highest roll is tied, only the tied players roll again. The winner places first and makes the game's first roll. A panel at the top shows everyone's rolls, then the settlement order: round 1 clockwise from the winner, round 2 in reverse. It stays until the first real roll. U undoes a placement roll; S or Esc cancels.
- **Rolls:** Space (or Enter) rolls. The result is decided the moment the key is pressed; two big dice then tumble in the middle of the screen with a rolling sound, show the total, and move to the corner. For real dice, type the total and press Enter, or use the 2-12 buttons. Each roll is credited to the next player in turn order; arrow keys move that pointer. U or Ctrl+Z undoes the last change of any kind (roll, robber move, piece, log entry, even a new board), up to 2 steps back.
- **Highlight:** hexes with the rolled number pulse and the rest dim for 8 seconds; the producing hexes stay outlined until the next roll. The hex under the robber never lights up and produces nothing; the screen says "Robber blocks ..." when its number comes up.
- **7:** nothing is produced. A red warning says anyone with more than 7 cards discards half, the screen edge flashes red, and the board goes straight into robber mode. Move the robber on the table, then type its new hex as number + resource letter: the number first, then W grain (wheat), L lumber, B brick, S wool (sheep) or O ore, e.g. `6W` or `10O`; `D` alone is the desert. G and T also work for grain and lumber. If two hexes of that resource share the number, both flash with a 1 and a 2: press one. The robber's own hex is never offered. Rolling is blocked until the robber is placed (U undoes the 7). R starts robber mode without a 7, for Knight cards; Esc cancels it. Clicking a hex also works with a mouse.
- **Robber marker:** a red ring and robber figure on a shaded hex, until it moves.
- **Pieces (optional, T, needs a mouse):** click a corner to place the selected player's settlement, again for a city, again to remove. Keys 1-6 pick the player. With pieces tracked, each roll lists what every player receives (1 per settlement, 2 per city).
- **Log (L):** every roll and what it produced, plus per-player totals received and spent. Settlements and cities placed after the first roll count as spending; roads and development cards are logged with buttons in the log. Placements before the first roll are the free starting setup.
- **Dice stats:** the log (L) and, with D, a small chart in the bottom-left corner of the board (projector window too) show how often each total has come up this game, with a line for how often fair dice would give it over as many rolls. Placement-order rolls are not counted.
- **Display:** the controls hide after 3 seconds without mouse movement, so the projector shows only the map. "Projector window" opens a map-only mirror (`?view=projector`) for a second screen on the same computer and browser. The board is sized in the projection mapping screen (J, Tile scale), O rotates it 90 degrees, H hides the dice and roll overlays, F toggles full screen, `?` shows every key. Keys never bring up the mouse toolbar. View settings are saved per window.
- **Saved game:** the game is kept in the browser's storage for that file, so closing the window or rebooting resumes it. N, M or P deal a fresh board; "New game" (G) opens the setup screen.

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
npm run build       # writes dist/catan-table.html and keyboard-table/catan-table.html
```

Commit `dist/catan-table.html` and `keyboard-table/` after changes: the Pi installer downloads it from `main`.

Layout:

- `src/model.ts`: pure rules (board generation, production, robber, log); tested by `src/model.test.ts`.
- `src/TableApp.tsx`: the React page (SVG board, controls, log).
- `src/main.tsx`: entry point; reads `?view=projector`.
- `scripts/build.js`: bundles with esbuild and inlines React, images, sounds and a Tailwind build into one HTML file.
- `assets/`: tile images and the dice and robber sounds.
- `pi/install-kiosk.sh`: Raspberry Pi installer.
- `keyboard-table/`: ready-to-copy folder for a Pi: the built board, `install.sh`, a copy of the installer and a key guide. `npm run build` refreshes it.

## Credits

- Terrain tiles: [Kenney Hexagon Pack](https://kenney.nl/assets/hexagon-pack) (CC0 1.0), recoloured, with resource icons from [Twemoji](https://github.com/twitter/twemoji) by Twitter, Inc. and contributors (CC BY 4.0).
- Sounds: [earshot](https://github.com/Leonxlnx/earshot) by Leon Lin (MIT), rendered from CC0 recordings.

## Maps

Press **M** to cycle the premade maps: standard (19 hexes), 5-6 player (30), small island (7), ring of islands around a lake (12), snowflake (19, six arms), crater lake (18 round a lake), hourglass (21), twin islands (20, split by a one-hex channel), four islands (28) and archipelago (six 3-hex islets). They are our own layouts in the spirit of the Seafarers and fan-made Catan maps; terrain and numbers are dealt at random each time. The setup screen (G) has the same choice.

To play your own layout, press **C** and pick a map file (or use "Load map file…" on the setup screen). The map is kept in the browser, so it's still in the M cycle after a reboot. `pi/maps/example-custom-map.json` shows the format:

- `cells`: the hexes, in axial coordinates `q` (across) and `r` (down the screen). Any shape works, including holes. Up to 60 cells.
- `terrain` (optional): how many of each terrain to shuffle into the cells that don't set their own. Set `"terrain"` on a cell to fix it.
- `numbers` (optional): number tokens 2-12 to shuffle onto the land. Set `"number"` on a cell to fix it, or `null` for the desert.
- `ports` (optional): harbors, from `any`, `wood`, `brick`, `wool`, `wheat`, `ore`.

## Fog of war

Tick **Fog of war** on the New game screen. About a third of the hexes start hidden as dark fog, each with a letter, and the desert stays visible. Hidden hexes do not light up, pay out, or take the robber. Placing a settlement or city in piece tracking (T) lifts the fog from the hexes around that corner; otherwise press **V** then the letter on the hex. **Shift+V** twice reveals the whole board.
