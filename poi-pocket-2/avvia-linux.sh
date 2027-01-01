#!/bin/sh
# Avvia POI Pocket su questo PC. Per chiuderlo: Ctrl+C.
cd "$(dirname "$0")" || exit 1
command -v python3 >/dev/null || { echo "Serve python3: sudo apt install python3"; exit 1; }
(sleep 1; xdg-open http://localhost:8080 >/dev/null 2>&1) &
echo "POI Pocket: http://localhost:8080  (Ctrl+C per chiudere)"
exec python3 -m http.server 8080 --bind 127.0.0.1
