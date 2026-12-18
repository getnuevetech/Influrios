#!/bin/sh
# Download DB-IP's free IP-to-country database (CC BY 4.0: the site footer credits DB-IP).
# Run at image build. DB-IP publishes one file a month; try this month, then last month.
# A failed download is not fatal: visitors whose country is unknown are let through.
set -u
OUT="${1:-/app/geoip/dbip-country-lite.mmdb}"
mkdir -p "$(dirname "$OUT")"
year=$(date -u +%Y)
month=$(date -u +%m)
prev_month=$(( ${month#0} - 1 ))
prev_year=$year
if [ "$prev_month" -eq 0 ]; then prev_month=12; prev_year=$(( year - 1 )); fi
for stamp in "$year-$month" "$(printf '%d-%02d' "$prev_year" "$prev_month")"; do
  url="https://download.db-ip.com/free/dbip-country-lite-$stamp.mmdb.gz"
  if curl -fsSL --max-time 120 "$url" -o "$OUT.gz" && gunzip -f "$OUT.gz"; then
    echo "geoip: $url"
    exit 0
  fi
done
echo "geoip: download failed; visitor country lookup will be off" >&2
rm -f "$OUT.gz"
exit 0
