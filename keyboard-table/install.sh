#!/usr/bin/env bash
# Installs the keyboard table board from this folder onto a Raspberry Pi:
# the board opens full screen in Chromium at login, with a "Catan Table"
# desktop shortcut. No internet needed once this folder is on the Pi.
#
#   bash install.sh                 # install and open at login
#   bash install.sh --no-autostart  # desktop shortcut only
#
# Needs Raspberry Pi OS with desktop and Chromium (sudo apt install chromium).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
exec bash "$here/install-kiosk.sh" "$here/catan-table.html" "$@"
