// Lifts, runs, rail, base-area buildings and POIs from OpenStreetMap, cached for a day so Overpass isn't hit per visitor.
import { getJSON, send } from './_util.js';
const B = { s: 39.842, w: -105.818, n: 39.902, e: -105.722 };
const bb = `${B.s},${B.w},${B.n},${B.e}`, base = '39.878,-105.775,39.895,-105.750';
const Q = `[out:json][timeout:60];(
  way["aerialway"](${bb});
  way["piste:type"="downhill"](${bb});
  way["railway"="rail"](${bb});
  way["building"](${base});
  node["amenity"~"restaurant|cafe|bar|pub"]["name"](${bb});
  node["natural"="peak"]["name"](${bb});
);out body geom;`;
const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
export default async function handler(req, res) {
  const errs = [];
  for (const u of SERVERS) {
    try {
      const d = await getJSON(u, { method: 'POST', body: 'data=' + encodeURIComponent(Q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }, 50000);
      return send(res, 200, d, 86400);
    } catch (e) { errs.push(e.message); }
  }
  send(res, 502, { error: 'overpass unavailable', details: errs }, 60);
}
