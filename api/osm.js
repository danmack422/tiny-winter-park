// Lifts, runs, rail, base-area buildings and POIs from OpenStreetMap, cached for a day so Overpass isn't hit per visitor.
import { getJSON, send } from './_util.js';
const B = { s: 39.842, w: -105.818, n: 39.902, e: -105.722 };
const bb = `${B.s},${B.w},${B.n},${B.e}`, base = '39.878,-105.775,39.895,-105.750';
const Q = `[out:json][timeout:25];(
  way["aerialway"](${bb});
  way["piste:type"="downhill"](${bb});
  way["railway"="rail"](${bb});
  way["building"](${base});
  node["amenity"~"restaurant|cafe|bar|pub"]["name"](${bb});
  node["natural"="peak"]["name"](${bb});
);out body geom;`;
const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
export default async function handler(req, res) {
  // ask every mirror at once and keep the first good answer
  try {
    const d = await Promise.any(SERVERS.map(u => getJSON(u, { method: 'POST', body: 'data=' + encodeURIComponent(Q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }, 28000)
      .then(d => { if (!d.elements || !d.elements.length) throw new Error(new URL(u).host + ' empty'); return d; })));
    send(res, 200, d, 86400);
  } catch (e) {
    send(res, 502, { error: 'overpass unavailable', details: (e.errors || [e]).map(x => x.message) }, 60);
  }
}
