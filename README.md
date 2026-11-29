# Tiny Colorado

Two tiny, live models in one site:

- `/`: **Tiny Winter Park** (below)
- `/den/`: **Tiny DEN**, Denver International. Live planes from community ADS-B (`/api/aircraft`, refreshed every few seconds), the A Line from RTD's GTFS-realtime feed (`/api/aline`), METAR and ATIS (`/api/den-wx`), and the airport layout from OpenStreetMap (`/api/den-osm`). Runway and taxiway lights come on at night. Add `?demo` for offline demo traffic.

# Tiny Winter Park

A tiny, live 3D model of Winter Park Resort, Colorado, in the spirit of tinysfo.com.

- **Real terrain:** USGS elevation via AWS Terrain Tiles, painted as winter. The forest is traced from USGS aerial imagery, then the ski runs are cut out of it.
- **Real lifts, runs, rail and base-area buildings** from OpenStreetMap, loaded live and cached for a day.
- **Live trains:** the California Zephyr (#5/#6, daily) and the Winter Park Express (Thu–Sun, Dec 10 – Apr 4) from the Amtraker feed. A train appears on the tracks when it's in the area and disappears inside the Moffat Tunnel.
- **Live weather:** temperature, wind, 24-hour snowfall, falling snow and fog from Open-Meteo.
- **Real sun:** the light, dusk and night follow the actual sun position over the resort.
- **Simulated:** chairs and cabins move at real lift speeds, plus riders, skiers and night groomers. Lift open/closed follows the posted hours until you plug in a live feed (below).

It has a small backend: Vercel functions in `/api` that fetch and cache the live feeds.

| Endpoint | What it returns | Cache |
| --- | --- | --- |
| `/api/lifts` | Live lift status and today's hours, plus every run's open/groomed state, from Winter Park's mountain-report feed (MtnPowder, resort id 5) | 60 s |
| `/api/trains` | Live positions of the California Zephyr and Winter Park Express (Amtraker) | 30 s |
| `/api/weather` | Mountain weather (Open-Meteo) | 10 min |
| `/api/osm` | Lifts, runs, rail, buildings (OpenStreetMap / Overpass) | 1 day |

If the backend isn't there (for example, a plain static host), the page falls back to calling the public sources directly, and lift status falls back to the posted hours.

## Run it locally

```
cd twp3d
python3 -m http.server 8000
```
Open http://localhost:8000. Add `?demo` to the URL to use a stand-in mountain with no network.

## Put it online (Vercel, works from a phone)

1. Push this folder to a GitHub repo.
2. On vercel.com, sign in with GitHub → Add New → Project → import the repo → Deploy. There are no settings to change.

## Knobs (js/data.js → CONFIG)

- `bbox`: the area shown.
- `exaggeration`: vertical stretch (1.25 by default) so the model reads well from above.
- `forestLum`: raise it if too few trees appear, lower it if meadows turn into forest.
- `trainNumbers`: which Amtrak trains to show.

## Attribution

Terrain: AWS Terrain Tiles / USGS 3DEP. Imagery (used only to find the forest): USGS National Map, with Esri World Imagery as a fallback. Map data © OpenStreetMap contributors. Trains: Amtraker (api-v3.amtraker.com), which mirrors Amtrak's Track Your Train. Weather: Open-Meteo. Lift details: Wikipedia.
