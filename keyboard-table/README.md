# Keyboard table board (ready to use)

Everything a Raspberry Pi needs to run the projector board with only a wireless
keyboard: no camera, no mouse, no internet during the game. Copy this whole
folder to the Pi (USB stick, or `git clone` this repo) and you're done.

## Install on the Pi

Raspberry Pi OS **with desktop**, projector on HDMI, wireless keyboard plugged in.

```bash
sudo apt install chromium        # once, if Chromium isn't installed yet
bash install.sh                  # run from inside this folder
```

The board then opens full screen at every login, there is a "Catan Table"
shortcut on the desktop, and Alt+F4 closes it. To try it on any computer,
just open `catan-table.html` in Chrome or Edge.

## Keys

| Key | What it does |
| --- | --- |
| Space | Roll the dice: two dice tumble with a rolling sound, then every hex with that number pulses for a few seconds |
| 2-12 then Enter | Record a real dice roll instead |
| S | Before the first roll: everyone rolls for who places first settlements (ties re-roll); the board shows the placement order. S or Esc cancels |
| U (or Ctrl+Z) | Undo the last change (roll, robber move, piece, log entry, new board), up to 2 steps back |
| ← → | Change whose roll is next |
| R | Move the robber without a 7 (Knight card) |
| N | Shuffle: deal a new board |
| M | Change map: standard 19-hex board ↔ 5-6 player 30-hex board |
| P | Players: 3 → 4 → 5 → 6 (5-6 players switches to the big board) |
| L | Game log, with dice stats |
| D | Dice stats on the board: how often each number came up vs fair dice |
| F | Full screen |
| `J` | Fit to table: corner pins and tile scale (`+` `-`) |
| O | Rotate the board |
| H | Hide the dice and messages |
| ? | Show all keys on screen |

N, M and P need a second press once a game has started, so a stray key can't wipe a game.

## Rolling a 7 and the robber

A 7 shows a red warning ("anyone with more than 7 cards discards half") and puts
the board straight into robber mode. Move the robber on the table, then type the
hex it now stands on as **number + resource letter**:

| Letter | Hex |
| --- | --- |
| W | Grain (wheat); G works too |
| L | Lumber (wood); T works too |
| B | Brick |
| S | Wool (sheep) |
| O | Ore |
| D | Desert (no number) |

Examples: `6W` grain 6, `10O` ore 10, `3S` wool 3, `D` desert (no number). If two hexes of the
same resource share that number, both flash with a 1 and a 2 on them: press
the one the robber is on. Backspace fixes a typo; U undoes the 7.

The robber's hex gets a red ring and the robber figure, is shaded, and does not
light up or produce until the robber moves again.

## Updating

This folder is rebuilt with every change to the board (`npm run build` in the
repo). Copy the new folder over and run `bash install.sh` again, then press F5
on the board.
