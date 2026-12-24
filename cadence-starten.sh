#!/bin/bash
# Startet die Cadence-Weboberfläche unter Linux und öffnet den Browser.
cd "$(dirname "$(readlink -f "$0")")" || exit 1
export PATH="$HOME/.local/bin:$PATH"
if curl -fs -o /dev/null http://localhost:8000/; then
  echo "Port 8000 antwortet schon, öffne den Browser."
  exec xdg-open http://localhost:8000
fi
[ -f web/dist/index.html ] || (cd web && npm ci && npm run build) || exit 1
exec .venv/bin/python -m cadence web --browser
