// Denver International's layout from OpenStreetMap: runways, taxiways, aprons, buildings, rail, roads. Cached a day.
import { getJSON, send } from './_util.js';
const bb = '39.800,-104.745,39.910,-104.600', core = '39.835,-104.715,39.880,-104.640';
const Q = `[out:json][timeout:50];(way["aeroway"~"^(runway|taxiway|apron|terminal|hangar)$"](${bb});relation["aeroway"="apron"](${bb});way["building"](39.838,-104.705,39.872,-104.650);way["railway"~"^(rail|light_rail)$"](${bb});way["highway"~"^(motorway|trunk|motorway_link)$"](${bb}););out body geom;`;
const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
export default async function handler(req, res) {
  try {
    const d = await Promise.any(SERVERS.map(u => getJSON(u, { method: 'POST', body: 'data=' + encodeURIComponent(Q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }, 55000)
      .then(d => { if (!d.elements || !d.elements.length) throw new Error(new URL(u).host + ' empty'); return d; })));
    send(res, 200, d, 86400);
  } catch (e) { send(res, 502, { error: 'overpass unavailable', details: (e.errors || [e]).map(x => x.message) }, 60); }
}
