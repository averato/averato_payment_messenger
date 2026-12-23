#!/bin/sh
# Make (or refresh) the map data the messenger serves itself:
#   $APM_MAPS_DIR/world.pmtiles     the map of the world (OpenStreetMap as vector tiles, Protomaps build)
#   $APM_MAPS_DIR/bulgaria.pmtiles  Bulgaria alone (GeoGame; the messenger's fallback)
#   $APM_MAPS_DIR/osrm/              walking routes (OSRM, foot profile)
#   APM_MAPS_DIR=~/averato/maps scripts/maps.sh [YYYYMMDD of the Protomaps build]
# Then recreate the osrm and messenger-web services. See docs/MAPS.md.
set -eu
DIR=${APM_MAPS_DIR:?set APM_MAPS_DIR}
DAY=${1:-$(date -u +%Y%m%d)}
BBOX=22.35,41.23,28.61,44.22                     # Bulgaria
OSRM=ghcr.io/project-osrm/osrm-backend:v6.0.0
PMTILES=1.31.2
mkdir -p "$DIR/bin" "$DIR/osrm.new"
cd "$DIR"
case $(uname -m) in aarch64|arm64) arch=arm64 ;; *) arch=x86_64 ;; esac
[ -x bin/pmtiles ] || curl -fsSL "https://github.com/protomaps/go-pmtiles/releases/download/v$PMTILES/go-pmtiles_${PMTILES}_Linux_$arch.tar.gz" | tar -xz -C bin pmtiles
bin/pmtiles extract "https://build.protomaps.com/$DAY.pmtiles" bulgaria.pmtiles.new --bbox=$BBOX --maxzoom=15
curl -fsSL -o osrm.new/bulgaria.osm.pbf https://download.geofabrik.de/europe/bulgaria-latest.osm.pbf
for step in "osrm-extract -p /opt/foot.lua /data/bulgaria.osm.pbf" "osrm-partition /data/bulgaria.osrm" "osrm-customize /data/bulgaria.osrm"; do
  docker run --rm -v "$DIR/osrm.new:/data" $OSRM $step >/dev/null
done
rm osrm.new/bulgaria.osm.pbf
mv bulgaria.pmtiles.new bulgaria.pmtiles
# The whole world (about 130 GB, zoom 0-15), read in pieces by phones anywhere: fetched
# in parallel and resumable (scripts/pget.py), checked, then swapped in.
[ "${MAPS_WORLD:-1}" = 1 ] && {
  python3 "$(dirname "$0")/pget.py" "https://build.protomaps.com/$DAY.pmtiles" world.pmtiles.new 8
  bin/pmtiles verify world.pmtiles.new
  mv world.pmtiles.new world.pmtiles
}
# Varna alone (about 6 MB): phones that saved it with earlier versions still use it offline.
bin/pmtiles extract bulgaria.pmtiles varna.pmtiles.new --bbox=27.75,43.12,28.10,43.30 --maxzoom=15
mv varna.pmtiles.new varna.pmtiles
rm -rf osrm.old; [ -d osrm ] && mv osrm osrm.old; mv osrm.new osrm; rm -rf osrm.old
echo "map data ready in $DIR ($(du -sh bulgaria.pmtiles | cut -f1) map, $(du -sh osrm | cut -f1) routes)"
