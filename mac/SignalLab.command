#!/bin/bash
# macOS: double-click to open SignalLab over your own SSH login.
set -o pipefail
server="${SIGNALLAB_HOST:-}"
if [ -z "$server" ]; then
    read -r -p "SSH destination (user@host or SSH alias): " server
fi
case "$server" in
    ""|-*) echo "Please supply a valid SSH destination."; exit 1 ;;
esac
url=http://127.0.0.1:8765
socket="/run/user/${SIGNALLAB_UID:-1000}/dashboard.sock"
echo "Connecting to $server..."
ssh -T -o ExitOnForwardFailure=yes -o ServerAliveInterval=20 -o ServerAliveCountMax=3 \
    -L "127.0.0.1:8765:$socket" "$server" \
    'systemctl --user start dashboard.service && echo dashboard-ready && exec cat' |
while IFS= read -r line; do
    if [ "$line" != dashboard-ready ]; then continue; fi
    ready=false
    for attempt in {1..12}; do
        if curl --noproxy '*' -fs --max-time 2 "$url/api/status" | grep -q '"sample"'; then
            echo "Dashboard connected at $url"
            echo "Keep this window open. Press Control-C to disconnect."
            ready=true
            open "$url"
            break
        fi
        sleep 1
    done
    if [ "$ready" = false ]; then
        echo "If the page didn't open, check dashboard.service on the server."
    fi
done
