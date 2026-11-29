// Live aircraft around Denver International from community ADS-B networks. First good answer wins.
import { getJSON, send } from './_util.js';
const LAT = 39.8561, LON = -104.6737, NM = 30;
const SOURCES = [
  `https://opendata.adsb.fi/api/v2/lat/${LAT}/lon/${LON}/dist/${NM}`,
  `https://api.airplanes.live/v2/point/${LAT}/${LON}/${NM}`,
  `https://api.adsb.lol/v2/point/${LAT}/${LON}/${NM}`
];
export default async function handler(req, res) {
  try {
    const { d, src } = await Promise.any(SOURCES.map(u => getJSON(u, {}, 7000).then(d => {
      const ac = d.ac || d.aircraft; if (!Array.isArray(ac)) throw new Error('bad shape'); return { d: { ...d, ac }, src: new URL(u).host };
    })));
    const ac = d.ac.filter(a => Number.isFinite(a.lat) && Number.isFinite(a.lon)).map(a => ({
      hex: a.hex, flight: (a.flight || '').trim(), reg: a.r || null, type: a.t || null, cat: a.category || null,
      lat: a.lat, lon: a.lon, alt: a.alt_baro === 'ground' ? 'ground' : (a.alt_baro ?? a.alt_geom ?? null),
      gs: a.gs ?? null, track: a.track ?? a.true_heading ?? null, vr: a.baro_rate ?? a.geom_rate ?? 0,
      seen: a.seen_pos ?? a.seen ?? 0, squawk: a.squawk || null
    }));
    send(res, 200, { now: Date.now(), source: src, ac }, 3);
  } catch (e) { send(res, 502, { error: 'adsb unavailable', details: (e.errors || [e]).map(x => x.message) }, 3); }
}
