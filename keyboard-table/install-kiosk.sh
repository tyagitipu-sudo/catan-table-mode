#!/usr/bin/env bash
# Sets up a Raspberry Pi (Raspberry Pi OS with desktop) to run table mode on
# its own, with no PC: the board opens full screen in Chromium at login.
#
#   bash install-kiosk.sh                  # download the latest board file
#   bash install-kiosk.sh /path/catan-table.html   # use a copy, e.g. from a USB stick
#   bash install-kiosk.sh --no-autostart   # install, but don't start at login
#   bash install-kiosk.sh --uninstall      # remove the autostart entry
#
# Re-run it any time to update the board file. It needs internet only to
# download; after that the game runs offline. If the GitHub repo is private,
# set GITHUB_TOKEN to a token that can read it:
#   GITHUB_TOKEN=github_pat_... bash install-kiosk.sh
set -euo pipefail

REPO="tyagitipu-sudo/catan-table-mode"
URL="https://raw.githubusercontent.com/$REPO/main/dist/catan-table.html"
DIR="$HOME/catan-table"
HTML="$DIR/catan-table.html"
LAUNCHER="$DIR/start.sh"
MARK="# catan-table-kiosk"

autostart=1
uninstall=0
src=""
for arg in "$@"; do
    case "$arg" in
        --no-autostart) autostart=0 ;;
        --uninstall) uninstall=1 ;;
        -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
        *) src="$arg" ;;
    esac
done

remove_autostart() {
    for f in "$HOME/.config/labwc/autostart" "$HOME/.config/lxsession/LXDE-pi/autostart"; do
        [ -f "$f" ] && sed -i "/$MARK/d" "$f"
    done
    if [ -f "$HOME/.config/wayfire.ini" ]; then
        sed -i "/$MARK/d" "$HOME/.config/wayfire.ini"
    fi
}

if [ "$uninstall" = 1 ]; then
    remove_autostart
    echo "Removed the table mode autostart. Files in $DIR were kept."
    exit 0
fi

mkdir -p "$DIR"
if [ -n "$src" ]; then
    cp "$src" "$HTML"
    echo "Copied $src"
else
    echo "Downloading the board file..."
    if [ -n "${GITHUB_TOKEN:-}" ]; then
        curl -fsSL -H "Authorization: Bearer $GITHUB_TOKEN" -H "Accept: application/vnd.github.raw" \
            "https://api.github.com/repos/$REPO/contents/dist/catan-table.html?ref=main" -o "$HTML.tmp"
    elif command -v curl >/dev/null; then
        curl -fsSL "$URL" -o "$HTML.tmp" || { echo "Download failed. If the repo is private, set GITHUB_TOKEN (see the top of this script) or pass a local copy of catan-table.html."; exit 1; }
    else
        wget -qO "$HTML.tmp" "$URL"
    fi
    mv "$HTML.tmp" "$HTML"
fi
grep -q 'id="root"' "$HTML" || { echo "That does not look like catan-table.html"; exit 1; }

BROWSER=""
for b in chromium chromium-browser; do
    if command -v "$b" >/dev/null; then BROWSER="$b"; break; fi
done
if [ -z "$BROWSER" ]; then
    echo "Chromium is not installed. Install it with: sudo apt install chromium"
    exit 1
fi

cat > "$LAUNCHER" <<LAUNCH
#!/usr/bin/env bash
# Opens table mode full screen. Close it with Alt+F4.
exec $BROWSER --kiosk --noerrdialogs --disable-infobars --no-first-run \\
    --start-maximized --password-store=basic \\
    --autoplay-policy=no-user-gesture-required \\
    --disable-features=Translate \\
    "file://$HTML"
LAUNCH
chmod +x "$LAUNCHER"

# Desktop shortcut, for starting it by hand.
mkdir -p "$HOME/Desktop"
cat > "$HOME/Desktop/catan-table.desktop" <<DESK
[Desktop Entry]
Type=Application
Name=Catan Table
Comment=Projector board for in-person games
Exec=$LAUNCHER
Terminal=false
DESK
chmod +x "$HOME/Desktop/catan-table.desktop"

if [ "$autostart" = 1 ]; then
    remove_autostart
    if [ -d "$HOME/.config/labwc" ] || command -v labwc >/dev/null; then
        mkdir -p "$HOME/.config/labwc"
        echo "$LAUNCHER & $MARK" >> "$HOME/.config/labwc/autostart"
        where="labwc"
    elif [ -f "$HOME/.config/wayfire.ini" ]; then
        if grep -q '^\[autostart\]' "$HOME/.config/wayfire.ini"; then
            sed -i "/^\[autostart\]/a catan_table = $LAUNCHER $MARK" "$HOME/.config/wayfire.ini"
        else
            printf '\n[autostart]\ncatan_table = %s %s\n' "$LAUNCHER" "$MARK" >> "$HOME/.config/wayfire.ini"
        fi
        where="wayfire"
    else
        mkdir -p "$HOME/.config/lxsession/LXDE-pi"
        f="$HOME/.config/lxsession/LXDE-pi/autostart"
        [ -f "$f" ] || cp /etc/xdg/lxsession/LXDE-pi/autostart "$f" 2>/dev/null || true
        echo "@$LAUNCHER $MARK" >> "$f"
        where="LXDE"
    fi
    echo "Table mode will open full screen at login ($where)."
fi

# Keep the projector from going blank mid-game.
if command -v raspi-config >/dev/null; then
    sudo raspi-config nonint do_blanking 1 && echo "Screen blanking turned off."
fi

echo
echo "Done. Start it now with: $LAUNCHER"
echo "Or double-click 'Catan Table' on the desktop. Alt+F4 closes it."
