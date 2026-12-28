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
# Each launch has a port of its own. Another program may have used an earlier one while it was free, and left something
# in the browser that would run at that address.
for attempt in 1 2 3 4 5 6 7 8 9 10; do
    port=$((20000 + $(od -An -N2 -tu2 /dev/urandom) % 29000))
    nc -z 127.0.0.1 "$port" 2>/dev/null || break
done
url="http://127.0.0.1:$port"
socket="/run/user/${SIGNALLAB_UID:-1000}/dashboard.sock"
echo "Connecting to $server..."
# launch.py prints a token that signs one browser in, and ends the session when this connection closes.
ssh -T -o ExitOnForwardFailure=yes -o ServerAliveInterval=20 -o ServerAliveCountMax=3 \
    -L "127.0.0.1:$port:$socket" "$server" 'exec python3 ~/dashboard/launch.py' |
while read -r word token; do
    if [ "$word" != dashboard-ready ]; then continue; fi
    if [[ ! "$token" =~ ^[A-Za-z0-9_-]{43}$ ]]; then
        echo "The server gave no sign-in token. Check that ~/dashboard on the server is up to date."
        continue
    fi
    ready=false
    for attempt in {1..12}; do
        if curl --noproxy '*' -fs --max-time 2 "$url/signin.html" | grep -q 'SignalLab'; then
            echo "Dashboard connected at $url"
            echo "Keep this window open. Press Control-C to disconnect, which signs the browser out."
            ready=true
            # Any program can read a command's arguments, so the token goes through a pipe. printf is part of the shell.
            printf 'open location "%s/signin.html#%s"\n' "$url" "$token" | osascript ||
                echo "Could not open the browser. Close this window and try again."
            break
        fi
        sleep 1
    done
    if [ "$ready" = false ]; then
        echo "If the page didn't open, check dashboard.service on the server."
    fi
done
