#!/bin/sh
# Walking routes for Bulgaria's neighbours (Bulgaria's own: scripts/maps.sh): one OSRM
# dataset per country, made one at a time in a memory-capped container (the machine's
# memory is shared with the AI models), served with --mmap (read from disk, little memory).
#   APM_MAPS_DIR=~/averato/maps scripts/routes.sh [country ...]
# Then recreate the osrm-* services. See docs/MAPS.md.
set -eu
DIR=${APM_MAPS_DIR:?set APM_MAPS_DIR}
OSRM=ghcr.io/project-osrm/osrm-backend:v6.0.0
LIMIT=${OSRM_MEMORY:-10g}
for c in ${*:-romania greece turkey serbia macedonia}; do
  new="$DIR/osrm-$c.new"
  rm -rf "$new"; mkdir -p "$new"
  curl -fsSL -o "$new/$c.osm.pbf" "https://download.geofabrik.de/europe/$c-latest.osm.pbf"
  for step in "osrm-extract -p /opt/foot.lua /data/$c.osm.pbf" "osrm-partition /data/$c.osrm" "osrm-customize /data/$c.osrm"; do
    docker run --rm --memory "$LIMIT" --memory-swap "$LIMIT" -v "$new:/data" $OSRM $step >/dev/null
  done
  rm "$new/$c.osm.pbf"
  rm -rf "$DIR/osrm-$c.old"; [ -d "$DIR/osrm-$c" ] && mv "$DIR/osrm-$c" "$DIR/osrm-$c.old"; mv "$new" "$DIR/osrm-$c"; rm -rf "$DIR/osrm-$c.old"
  echo "$c: $(du -sh "$DIR/osrm-$c" | cut -f1)"
done
