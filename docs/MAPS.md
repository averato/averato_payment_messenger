# Our own map and walking routes

The messenger serves its own map and walking routes, so no third party sees where people look or where they walk.

| What | Where | Made from |
|---|---|---|
| The map of the world | `/maps/world.pmtiles`, one file served by the web app's nginx (HTTP ranges), about 130 GB, zoom 0–15 | OpenStreetMap as vector tiles (a daily Protomaps build), drawn in the browser with protomaps-leaflet |
| The map of Bulgaria | `/maps/bulgaria.pmtiles`, about 470 MB: GeoGame's, and the messenger's if the world file is missing | the same |
| Saved for offline use | "Save the map around me": the phone reads every piece of the map file covering 8 km around it (zoom 0–15) and the service worker keeps them; without a connection it answers from them. Anywhere in the world. Phones that saved `/maps/varna.pmtiles` with earlier versions keep it | the same |
| Walking routes | `/api/route/<lng,lat>;<lng,lat>` (Bulgaria, the `osrm` service) and `/api/route/<ro\|gr\|tr\|rs\|mk>/…` (Romania, Greece, Turkey, Serbia, North Macedonia: `osrm-ro` … `osrm-mk`, read from disk with `--mmap`); the app tries the countries whose area holds both ends; limited to 10 a second in all | OSRM v6 with the foot profile over each country's OpenStreetMap data (Geofabrik), made one country at a time in a memory-capped container (`scripts/routes.sh`) |

**Making or refreshing the data** (once a month is plenty; the world file takes a few hours):

```
APM_MAPS_DIR=~/averato/maps scripts/maps.sh            # MAPS_WORLD=0 to skip the world file
APM_MAPS_DIR=~/averato/maps scripts/routes.sh          # the neighbours' walking routes
docker compose -p averato-messenger -f deploy/compose.yml --env-file deploy/.env up -d --force-recreate osrm osrm-ro osrm-gr osrm-tr osrm-rs osrm-mk messenger-web
```

`APM_MAPS_DIR` is set in `deploy/.env` (and `deploy/staging.env`); the live site and the test city share the same files, read-only.

If the map file is missing (development), the app falls back to OpenStreetMap's own tiles. Without OSRM, the app shows only the straight direction and distance.

**Credits:** map data © OpenStreetMap contributors (ODbL), shown on the map; tiles by Protomaps; routing by OSRM (BSD-2).

**Where the map opens:** at the phone's own position (its GPS, which never leaves the phone), the first time it is known
while the map is open; otherwise where the person last looked; otherwise Varna.

**Privacy:** every piece of the map comes from this site, never a third party. Like any server, ours sees which pieces
are read; it keeps no record of them.

