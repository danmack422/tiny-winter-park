// Data layer: geography, terrain + imagery tiles, OpenStreetMap, live trains, live weather, time and sun.

export const CONFIG = {
  // Area around Winter Park Resort (south, west, north, east)
  bbox: { s: 39.842, w: -105.818, n: 39.902, e: -105.722 },
  demZoom: 13,
  imgZoom: 15,
  exaggeration: 1.25,
  // Imagery pixels darker than this (0-255) and green-ish count as forest. Raise it if too few trees appear.
  forestLum: 92,
  demUrl: (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
  imageryUrls: [
    (z, x, y) => `https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/${z}/${y}/${x}`,
    (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`
  ],
  overpass: ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'],
  trainsUrl: 'https://api-v3.amtraker.com/v3/trains',
  weatherUrl: 'https://api.open-meteo.com/v1/forecast?latitude=39.886,39.861&longitude=-105.763,-105.777&elevation=2743,3676' +
    '&current=temperature_2m,apparent_temperature,snowfall,weather_code,cloud_cover,wind_speed_10m,wind_gusts_10m,is_day' +
    '&hourly=snow_depth&daily=snowfall_sum,sunrise,sunset&past_days=1&forecast_days=2' +
    '&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=America%2FDenver',
  // Backend (Vercel functions in /api). Each falls back to the public source when the backend isn't there.
  api: { osm: '/api/osm', trains: '/api/trains', weather: '/api/weather', lifts: '/api/lifts' },
  trainNumbers: ['5', '6', '1105', '1106', '1107', '1108']
};

/* ---------- geography ---------- */
const B = CONFIG.bbox;
export const ORIGIN = { lat: (B.s + B.n) / 2, lon: (B.w + B.e) / 2 };
const M_LAT = 110540, M_LON = 111320 * Math.cos(ORIGIN.lat * Math.PI / 180);
export const toXZ = (lat, lon) => [(lon - ORIGIN.lon) * M_LON, -(lat - ORIGIN.lat) * M_LAT];
export const toLL = (x, z) => [ORIGIN.lat - z / M_LAT, ORIGIN.lon + x / M_LON];
export const WORLD = (() => { const [x0, z0] = toXZ(B.n, B.w), [x1, z1] = toXZ(B.s, B.e); return { x0, z0, x1, z1, w: x1 - x0, d: z1 - z0 }; })();

const tileX = (lon, z) => (lon + 180) / 360 * 2 ** z;
const tileY = (lat, z) => { const r = lat * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z; };

function loadImg(url, timeout = 15000) {
  return new Promise((res, rej) => {
    const im = new Image(); im.crossOrigin = 'anonymous';
    const t = setTimeout(() => { im.src = ''; rej(new Error('timeout ' + url)); }, timeout);
    im.onload = () => { clearTimeout(t); res(im); };
    im.onerror = () => { clearTimeout(t); rej(new Error('load ' + url)); };
    im.src = url;
  });
}

// Fetches and stitches the tiles covering the bbox, cropped exactly to it.
async function mosaic(urlFn, z, maxPx = 4096) {
  const fx0 = tileX(B.w, z), fx1 = tileX(B.e, z), fy0 = tileY(B.n, z), fy1 = tileY(B.s, z);
  const tx0 = Math.floor(fx0), tx1 = Math.floor(fx1), ty0 = Math.floor(fy0), ty1 = Math.floor(fy1);
  const full = document.createElement('canvas');
  full.width = (tx1 - tx0 + 1) * 256; full.height = (ty1 - ty0 + 1) * 256;
  const fc = full.getContext('2d', { willReadFrequently: true });
  const jobs = [];
  for (let x = tx0; x <= tx1; x++) for (let y = ty0; y <= ty1; y++)
    jobs.push(loadImg(urlFn(z, x, y)).then(im => fc.drawImage(im, (x - tx0) * 256, (y - ty0) * 256)));
  await Promise.all(jobs);
  const cx = (fx0 - tx0) * 256, cy = (fy0 - ty0) * 256, cw = (fx1 - fx0) * 256, ch = (fy1 - fy0) * 256;
  const sc = Math.min(1, maxPx / Math.max(cw, ch));
  const out = document.createElement('canvas');
  out.width = Math.round(cw * sc); out.height = Math.round(ch * sc);
  const oc = out.getContext('2d', { willReadFrequently: true });
  oc.drawImage(full, cx, cy, cw, ch, 0, 0, out.width, out.height);
  oc.getImageData(0, 0, 1, 1); // throws if the canvas is tainted (no CORS)
  return out;
}

// Mercator pixel fraction of a lat/lon inside the bbox crop (0..1)
export function llFrac(lat, lon) {
  const z = 20, fx0 = tileX(B.w, z), fx1 = tileX(B.e, z), fy0 = tileY(B.n, z), fy1 = tileY(B.s, z);
  return [(tileX(lon, z) - fx0) / (fx1 - fx0), (tileY(lat, z) - fy0) / (fy1 - fy0)];
}
export const xzFrac = (x, z) => { const [lat, lon] = toLL(x, z); return llFrac(lat, lon); };

// High-resolution USGS 3DEP terrain built into the site by the GitHub job (scripts/build_terrain.py).
async function loadHiresDEM() {
  const r = await fetch('/terrain/winter-park-dem.json', { cache: 'no-cache' });
  if (!r.ok || !/json/.test(r.headers.get('content-type') || '')) throw new Error('no hi-res terrain yet');
  const meta = await r.json();
  const im = await loadImg('/terrain/winter-park-dem.png', 60000);
  const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height;
  const c = cv.getContext('2d', { willReadFrequently: true }); c.drawImage(im, 0, 0);
  const W = im.width, H = im.height, px = c.getImageData(0, 0, W, H).data, h = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) h[i] = px[i * 4] * 256 + px[i * 4 + 1] + px[i * 4 + 2] / 256 - 32768;
  return { W, H, h, real: true, hires: true, meta };
}
// Forest mask baked by the GitHub job from aerial imagery, aligned with the elevation grid.
export async function loadForest() {
  const im = await loadImg('/terrain/winter-park-forest.png', 30000);
  const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height;
  const c = cv.getContext('2d', { willReadFrequently: true }); c.drawImage(im, 0, 0);
  const px = c.getImageData(0, 0, im.width, im.height).data, a = new Uint8Array(im.width * im.height);
  for (let i = 0; i < a.length; i++) a[i] = px[i * 4];
  return { W: im.width, H: im.height, a };
}
export async function loadDEM() {
  try { return await loadHiresDEM(); } catch (e) { console.info('using standard terrain:', e.message); }
  const cv = await mosaic(CONFIG.demUrl, CONFIG.demZoom, 1024);
  const { width: W, height: H } = cv, px = cv.getContext('2d').getImageData(0, 0, W, H).data;
  const h = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) h[i] = px[i * 4] * 256 + px[i * 4 + 1] + px[i * 4 + 2] / 256 - 32768;
  return { W, H, h, real: true };
}

export function fakeDEM() {
  // A stand-in mountain shaped roughly like Winter Park, for offline/demo use.
  const W = 400, H = 320, h = new Float32Array(W * H);
  const peaks = [[.38, .38, 3676, .16], [.25, .45, 3415, .12], [.55, .55, 3260, .14], [.13, .55, 3400, .1], [.62, .2, 3600, .12]];
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const u = i / W, v = 1 - j / H; let e = 2740 + (1 - v) * 120;
    for (const [px, py, pe, r] of peaks) { const d = Math.hypot((u - px) * 1.2, v - py); e = Math.max(e, pe - (pe - 2740) * Math.min(1, (d / (r * 2.4)) ** 1.25)); }
    e += Math.sin(u * 61) * Math.cos(v * 47) * 18 + Math.sin(u * 23 + v * 31) * 25;
    if (v > .78) e = Math.min(e, 2745 + (1 - v) * 40);
    h[j * W + i] = e;
  }
  return { W, H, h, real: false };
}

export async function loadImagery(maxPx = 4096) {
  for (const fn of CONFIG.imageryUrls) {
    try { return await mosaic(fn, CONFIG.imgZoom, maxPx); } catch (e) { console.warn('imagery source failed', e.message); }
  }
  return null;
}

/* ---------- OpenStreetMap ---------- */
const OSM_KEY = 'twp-osm-v2';
export async function loadOSM() {
  try { const r = await fetch('/terrain/winter-park-osm.json'); if (r.ok && /json/.test(r.headers.get('content-type') || '')) { const j = await r.json(); if (j.elements && j.elements.length) return j; } } catch (e) {}
  try { const c = JSON.parse(localStorage.getItem(OSM_KEY) || 'null'); if (c && Date.now() - c.t < 864e5) return c.d; } catch (e) {}
  const save = d => { try { localStorage.setItem(OSM_KEY, JSON.stringify({ t: Date.now(), d })); } catch (e) {} return d; };
  try { return save(await getJSON(CONFIG.api.osm, 40000)); } catch (e) { console.warn('backend osm unavailable, going direct', e.message); }
  const bb = `${B.s},${B.w},${B.n},${B.e}`, base = '39.878,-105.775,39.895,-105.750';
  const q = `[out:json][timeout:25];(way["aerialway"](${bb});way["piste:type"="downhill"](${bb});way["railway"="rail"](${bb});way["building"](${base});node["amenity"~"restaurant|cafe|bar|pub"]["name"](${bb});node["natural"="peak"]["name"](${bb}););out body geom;`;
  // ask every mirror at once and keep the first good answer
  return save(await Promise.any(CONFIG.overpass.map(u => getJSON(u + '?data=' + encodeURIComponent(q), 30000).then(d => { if (!d.elements || !d.elements.length) throw new Error('empty'); return d; }))));
}

export function parseOSM(d) {
  const lifts = [], pistes = [], rails = [], buildings = [], pois = [];
  for (const el of d.elements || []) {
    const t = el.tags || {};
    if (el.type === 'node') {
      if (t.natural === 'peak') pois.push({ kind: 'peak', name: t.name, ele: +t.ele || null, lat: el.lat, lon: el.lon });
      else pois.push({ kind: 'food', name: t.name, lat: el.lat, lon: el.lon });
      continue;
    }
    const g = (el.geometry || []).filter(Boolean).map(p => [p.lat, p.lon]);
    if (g.length < 2) continue;
    if (t.aerialway && !['station', 'pylon', 'goods', 'zip_line'].includes(t.aerialway)) lifts.push({ id: el.id, name: t.name || '', type: t.aerialway, occ: +t['aerialway:occupancy'] || null, pts: g, tags: t });
    else if (t['piste:type'] === 'downhill') {
      const closed = el.nodes && el.nodes[0] === el.nodes[el.nodes.length - 1];
      pistes.push({ id: el.id, name: t['piste:name'] || t.name || '', diff: t['piste:difficulty'] || 'intermediate', area: closed && t.area !== 'no', pts: g, groom: t['piste:grooming'] || '' });
    } else if (t.railway === 'rail') rails.push({ id: el.id, nodes: el.nodes || [], pts: g, tunnel: t.tunnel === 'yes', name: t.name || '' });
    else if (t.building) buildings.push({ pts: g, levels: +t['building:levels'] || 0, h: parseFloat(t.height) || 0, name: t.name || '' });
  }
  return { lifts, pistes, rails, buildings, pois };
}

/* ---------- lift reference data (Wikipedia) ---------- */
export const LIFT_INFO = [
  ['The Gondola', 'Gondola', 10, 2018, 'Winter Park', 'Base village to Sunspot.'],
  ['Village Cabriolet', 'Cabriolet', 8, 2008, 'Getting around', 'Open-air cabins from the Vintage lot to the village.'],
  ['Panoramic Express', 'High-speed six', 6, 2007, 'Parsenn Bowl', 'Tops out at the 12,060 ft summit.'],
  ['Super Gauge Express', 'High-speed six', 6, 2005, 'Mary Jane', ''],
  ['Sunnyside Express', 'High-speed six', 6, 2019, 'Mary Jane', ''],
  ['Wild Spur Express', 'High-speed six', 6, 2023, 'Vasquez Ridge', 'Has a midway load station for lapping the ridge.'],
  ['Explorer Express', 'High-speed quad', 4, 1999, 'Winter Park', 'Called Eskimo Express until 2020.'],
  ['Gemini Express', 'High-speed quad', 4, 1993, 'Winter Park', ''],
  ['High Lonesome Express', 'High-speed quad', 4, 1991, 'Mary Jane', ''],
  ['Olympia Express', 'High-speed quad', 4, 1996, 'Winter Park', ''],
  ['Prospector Express', 'High-speed quad', 4, 1994, 'Winter Park', ''],
  ['Arrow', 'Triple', 3, 1979, 'Winter Park', 'Also runs the summer alpine slide.'],
  ['Eagle Wind', 'Triple', 3, 2006, 'Eagle Wind', 'Replaced the Outrigger chair.'],
  ['Endeavour', 'Triple', 3, 1993, 'Winter Park', ''],
  ['Challenger', 'Double', 2, 1974, 'Mary Jane', ''],
  ['Discovery', 'Double', 2, 1984, 'Winter Park', ''],
  ['Galloping Goose', 'Double', 2, 1974, 'Mary Jane', ''],
  ['Iron Horse', 'Double', 2, 1974, 'Mary Jane', ''],
  ['Looking Glass', 'Double', 2, 1966, 'Winter Park', 'The oldest lift still spinning here.'],
  ['Pony Express', 'Double', 2, 1974, 'Mary Jane', '']
].map(([name, type, seats, year, ter, note]) => ({ name, type, seats, year, ter, note }));
const norm = s => (s || '').toLowerCase().replace(/express|lift|chair|the|\W/g, '');
// older or alternate names used by the resort feed and OpenStreetMap
const ALIAS = { hilonesome: 'High Lonesome Express', cabriolet: 'Village Cabriolet', eskimo: 'Explorer Express', pioneer: 'Wild Spur Express', zephyr: 'The Gondola', gondola: 'The Gondola', sunnyside: 'Sunnyside Express', outrigger: 'Eagle Wind', endeavor: 'Endeavour' };
export const matchLift = name => { const a = ALIAS[norm(name)]; if (a) return LIFT_INFO.find(l => l.name === a); const n = norm(name); return n ? LIFT_INFO.find(l => norm(l.name) === n || (n.length > 3 && (norm(l.name).startsWith(n) || n.startsWith(norm(l.name))))) : null; };

/* ---------- live: trains ---------- */
export async function loadTrains() {
  let d; try { d = await getJSON(CONFIG.api.trains); } catch (e) { d = await getJSON(CONFIG.trainsUrl); }
  const out = [];
  for (const [num, list] of Object.entries(d || {})) {
    for (const t of list || []) {
      const route = t.routeName || '';
      if (CONFIG.trainNumbers.includes(String(num)) || /winter park/i.test(route)) out.push({
        id: t.trainID || `${num}`, num: String(t.trainNum || num), route, lat: +t.lat, lon: +t.lon,
        heading: t.heading, speed: +t.velocity || 0, state: t.trainState || '', updated: t.updatedAt || t.lastValTS || null,
        stations: (t.stations || []).map(s => ({ code: s.code, name: s.name, schArr: s.schArr, arr: s.arr, dep: s.dep, status: s.status }))
      });
    }
  }
  return out;
}

/* ---------- live: weather ---------- */
export async function loadWeather() {
  let d; try { d = await getJSON(CONFIG.api.weather); } catch (e) { d = await getJSON(CONFIG.weatherUrl); }
  // two locations come back as an array: [base 9,000 ft, summit 12,060 ft]
  const arr = Array.isArray(d) ? d : [d], base = arr[0], top = arr[arr.length - 1];
  d = top; const c = d.current || {};
  let depth = null;
  if (d.hourly && d.hourly.snow_depth) { const now = Date.now(), times = d.hourly.time.map(t => +new Date(t)); let k = 0; for (let i = 0; i < times.length; i++) if (Math.abs(times[i] - now) < Math.abs(times[k] - now)) k = i; depth = d.hourly.snow_depth[k]; }
  return {
    baseTemp: base.current ? base.current.temperature_2m : null, isDay: c.is_day,
    temp: c.temperature_2m, feels: c.apparent_temperature, code: c.weather_code, cloud: c.cloud_cover,
    wind: c.wind_speed_10m, gust: c.wind_gusts_10m, snowfall: c.snowfall,
    snow24: d.daily && d.daily.snowfall_sum ? d.daily.snowfall_sum[1] : null, depthIn: depth == null ? null : depth * 39.37
  };
}
export const WX = { 0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Freezing fog', 51: 'Drizzle', 53: 'Drizzle', 55: 'Drizzle', 61: 'Rain', 63: 'Rain', 65: 'Heavy rain', 71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains', 85: 'Snow showers', 86: 'Heavy snow showers', 95: 'Thunderstorm' };
export const isSnowCode = c => [71, 73, 75, 77, 85, 86].includes(c);

export async function loadLiftStatus() {
  const d = await getJSON(CONFIG.api.lifts);
  if (!d || !Array.isArray(d.lifts)) throw new Error('no lift data');
  return d;
}
async function getJSON(url, timeout = 20000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeout);
  const r = await fetch(url, { cache: 'no-store', signal: ctl.signal }).finally(() => clearTimeout(t));
  if (!r.ok || !/json/.test(r.headers.get('content-type') || '')) throw new Error(url + ' ' + r.status);
  return r.json();
}

/* ---------- time ---------- */
const fmtr = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Denver', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
export function mountainNow(date = new Date()) {
  const p = {}; for (const x of fmtr.formatToParts(date)) p[x.type] = x.value;
  const y = +p.year, m = +p.month, d = +p.day, h = (+p.hour % 24) + (+p.minute) / 60 + (+p.second) / 3600;
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay(), k = y * 10000 + m * 100 + d;
  const open = (wd === 0 || wd === 6) && k >= 20261205 ? 8 : 9;
  return { y, m, d, h, wd, k, open, close: 16, season: k >= 20261113 && k <= 20270418, early: k < 20261212 };
}
export const fmtH = h => { h = ((h % 24) + 24) % 24; const H = Math.floor(h), M = Math.floor((h - H) * 60); return `${(H % 12) || 12}:${String(M).padStart(2, '0')} ${H < 12 ? 'AM' : 'PM'}`; };

/* ---------- sun ---------- */
export function sunPosition(date, lat = ORIGIN.lat, lon = ORIGIN.lon) {
  const rad = Math.PI / 180, d = date / 864e5 + 2440587.5 - 2451545;
  const g = (357.529 + 0.98560028 * d) * rad, q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * rad, e = (23.439 - 0.00000036 * d) * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = (18.697374558 + 24.06570982441908 * d) % 24;
  const ha = ((gmst * 15 + lon) * rad - ra), la = lat * rad;
  const el = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha));
  const az = Math.atan2(-Math.sin(ha), Math.tan(dec) * Math.cos(la) - Math.sin(la) * Math.cos(ha));
  return { el, az };
}
