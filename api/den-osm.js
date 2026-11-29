// Denver International's layout from OpenStreetMap: runways, taxiways, aprons, buildings, rail, roads. Cached a day.
import { getJSON, send } from './_util.js';
const bb = '39.800,-104.745,39.910,-104.600', core = '39.835,-104.715,39.880,-104.640';
const Q = `[out:json][timeout:25];(
  way["aeroway"~"^(runway|taxiway|taxilane|apron|terminal|hangar|stopway|helipad)$"](${bb});
  relation["aeroway"~"^(apron|terminal)$"](${bb});
  way["building"](${core});
  way["railway"~"^(rail|light_rail)$"](${bb});
  way["highway"~"^(motorway|trunk|primary|secondary|motorway_link|trunk_link)$"](${bb});
  way["amenity"="parking"](${bb});
  way["natural"="water"](${bb});
);out body geom;`;
const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
export default async function handler(req, res) {
  try {
    const d = await Promise.any(SERVERS.map(u => getJSON(u, { method: 'POST', body: 'data=' + encodeURIComponent(Q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }, 28000)
      .then(d => { if (!d.elements || !d.elements.length) throw new Error(new URL(u).host + ' empty'); return d; })));
    send(res, 200, d, 86400);
  } catch (e) { send(res, 502, { error: 'overpass unavailable', details: (e.errors || [e]).map(x => x.message) }, 60); }
}
