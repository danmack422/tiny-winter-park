// DEN weather: latest METAR from aviationweather.gov, plus the digital ATIS text when available.
import { getJSON, send } from './_util.js';
export default async function handler(req, res) {
  const [metar, atis] = await Promise.allSettled([
    getJSON('https://aviationweather.gov/api/data/metar?ids=KDEN&format=json', {}, 8000),
    getJSON('https://datis.clowd.io/api/KDEN', {}, 8000)
  ]);
  const m = metar.status === 'fulfilled' && Array.isArray(metar.value) ? metar.value[0] : null;
  const a = atis.status === 'fulfilled' && Array.isArray(atis.value) ? atis.value : null;
  if (!m && !a) return send(res, 502, { error: 'weather unavailable' }, 60);
  send(res, 200, {
    metar: m ? { raw: m.rawOb, temp: m.temp, dewp: m.dewp, wdir: m.wdir, wspd: m.wspd, wgst: m.wgst ?? null, visib: m.visib, wx: m.wxString || '', clouds: m.clouds || [], cat: m.fltCat || m.fltcat || null, time: m.reportTime || m.obsTime || null } : null,
    atis: a ? a.map(x => ({ type: x.type, code: x.code, text: x.datis })) : null
  }, 120);
}
