// Tiny DEN: a small live model of Denver International Airport.
import * as THREE from 'three';
import { MapControls } from 'three/addons/MapControls.js';

const $ = id => document.getElementById(id);
const DEMO = new URLSearchParams(location.search).has('demo');
const MOBILE = matchMedia('(pointer:coarse)').matches || innerWidth < 700;
const FIELD_FT = 5434;
const B = { s: 39.800, w: -104.745, n: 39.910, e: -104.600 };
const O = { lat: 39.856, lon: -104.673 };
const M_LAT = 110540, M_LON = 111320 * Math.cos(O.lat * Math.PI / 180);
const toXZ = (lat, lon) => [(lon - O.lon) * M_LON, -(lat - O.lat) * M_LAT];
const [WX0, WZ0] = toXZ(B.n, B.w), [WX1, WZ1] = toXZ(B.s, B.e), WW = WX1 - WX0, WD = WZ1 - WZ0;
const PLANE_SCALE = 2.2;
const rnd = (a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; })(80249);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const status = m => { $('loading').textContent = m; };
const note = m => { const n = $('demo'); if (m) { n.textContent = m; n.hidden = false; } else n.hidden = true; };

/* ---------- airlines (colors only, no logos) ---------- */
const AL = {
  UAL: ['United', '#eef1f5', '#1d3c8f', '#8fa3b8'], SKW: ['SkyWest', '#eef1f5', '#2b4a8f'], RPA: ['Republic', '#eef1f5', '#1d3c8f'], ASH: ['Mesa', '#eef1f5', '#1d3c8f'], GJS: ['GoJet', '#eef1f5', '#1d3c8f'],
  SWA: ['Southwest', '#304cb2', '#e31837', '#f9b612'], FFT: ['Frontier', '#eef1f5', '#127a3e'], AAL: ['American', '#c6ccd2', '#b61f23'], ENY: ['Envoy', '#c6ccd2', '#b61f23'], PDT: ['Piedmont', '#c6ccd2', '#b61f23'],
  DAL: ['Delta', '#eef1f5', '#a7192e', '#0b2a5b'], EDV: ['Endeavor', '#eef1f5', '#a7192e'], ASA: ['Alaska', '#eef1f5', '#01426a'], QXE: ['Horizon', '#eef1f5', '#01426a'], JBU: ['JetBlue', '#eef1f5', '#0a2a5e'],
  NKS: ['Spirit', '#ffe600', '#ffe600'], AAY: ['Allegiant', '#eef1f5', '#f7a21b'], SCX: ['Sun Country', '#eef1f5', '#f47920'], BRE: ['Breeze', '#eef1f5', '#1e3a8a'], MXY: ['Breeze', '#eef1f5', '#1e3a8a'],
  FDX: ['FedEx', '#eef1f5', '#4d148c'], UPS: ['UPS', '#5a3a22', '#5a3a22'], ACA: ['Air Canada', '#eef1f5', '#1a1a1a'], WJA: ['WestJet', '#eef1f5', '#00a7b5'], VOI: ['Volaris', '#eef1f5', '#9b2a6c'],
  AMX: ['Aeroméxico', '#eef1f5', '#0b2240'], BAW: ['British Airways', '#eef1f5', '#2a4b8d'], DLH: ['Lufthansa', '#eef1f5', '#0a1d3d'], ICE: ['Icelandair', '#eef1f5', '#0b2d6b'], AFR: ['Air France', '#eef1f5', '#002157'],
  KLM: ['KLM', '#eef1f5', '#00a1de'], CMP: ['Copa', '#eef1f5', '#0b2d6b'], HAL: ['Hawaiian', '#eef1f5', '#5a2a82'], KAL: ['Korean Air', '#eef1f5', '#00a0dd'], ANA: ['ANA', '#eef1f5', '#0b2d6b'],
  SWG: ['Sunwing', '#eef1f5', '#f6a01a'], CPZ: ['Compass', '#eef1f5', '#a7192e'], ATN: ['ATI', '#eef1f5', '#555'], GTI: ['Atlas', '#eef1f5', '#1a1a1a'], KAP: ['Cape Air', '#eef1f5', '#1d3c8f']
};
const airlineOf = cs => { const p = (cs || '').slice(0, 3).toUpperCase(); return /^[A-Z]{3}$/.test(p) && AL[p] ? { code: p, name: AL[p][0], body: AL[p][1], tail: AL[p][2], belly: AL[p][3] || null } : null; };
function sizeOf(a) {
  const t = a.type || '', c = a.cat || '';
  if (/^(B74|B77|B78|A33|A34|A35|A38|B76|MD11|A30)/.test(t) || c === 'A5') return 62;
  if (/^B75/.test(t) || c === 'A4') return 47;
  if (/^(B73|B3|A31|A32|A2|B71|MD8|MD9|BCS3|A22)/.test(t) || c === 'A3') return 38;
  if (/^(E1|E7|E9|CRJ|BCS1|E3|E2)/.test(t)) return 31;
  if (/^(DH8|AT7|AT4|Q4|SF34|PC12|B190)/.test(t) || c === 'A2') return 21;
  if (c === 'A7' || /^(EC|AS3|B06|R44|H60|S76|A139)/.test(t)) return 13;
  return 12;
}

/* ---------- renderer ---------- */
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, MOBILE ? 1.6 : 2)); renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
$('stage').appendChild(renderer.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color('#cfdbe8'); scene.fog = new THREE.Fog('#dfe7f0', 12000, 30000);
const camera = new THREE.PerspectiveCamera(32, innerWidth / innerHeight, 30, 90000);
const controls = new MapControls(camera, renderer.domElement);
controls.enableDamping = true; controls.dampingFactor = .08; controls.maxPolarAngle = 1.25; controls.minDistance = 200; controls.maxDistance = 26000;
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });
const hemi = new THREE.HemisphereLight('#e4eeff', '#b8ae94', 1.5); scene.add(hemi);
const sun = new THREE.DirectionalLight('#fff4e0', 2.6); sun.castShadow = true;
sun.shadow.mapSize.set(MOBILE ? 2048 : 4096, MOBILE ? 2048 : 4096);
Object.assign(sun.shadow.camera, { left: -9000, right: 9000, top: 9000, bottom: -9000, near: 100, far: 60000 }); sun.shadow.bias = -0.0003; sun.shadow.normalBias = 3;
scene.add(sun, sun.target);

const S = { planes: new Map(), labels: [], trains: new Map(), rails: [], seen: new Set(), selected: null, follow: null, wx: null, errors: {}, labelsOn: true, demo: false };
try { S.seen = new Set(JSON.parse(localStorage.getItem('tinyden-seen') || '[]')); } catch (e) {}

/* ---------- OpenStreetMap ---------- */
async function getJSON(url, timeout = 20000, opts = {}) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeout);
  try { const r = await fetch(url, { cache: 'no-store', signal: ctl.signal, ...opts }); if (!r.ok || !/json/.test(r.headers.get('content-type') || '')) throw new Error(url + ' ' + r.status); return await r.json(); }
  finally { clearTimeout(t); }
}
const MIRRORS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
const DQ = `[out:json][timeout:50];(way["aeroway"~"^(runway|taxiway|apron|terminal|hangar)$"](39.800,-104.745,39.910,-104.600);relation["aeroway"="apron"](39.800,-104.745,39.910,-104.600);way["building"](39.838,-104.705,39.872,-104.650);way["railway"~"^(rail|light_rail)$"](39.800,-104.745,39.910,-104.600);way["highway"~"^(motorway|trunk|motorway_link)$"](39.800,-104.745,39.910,-104.600););out body geom;`;
async function loadOSM() {
  const KEY = 'tinyden-osm-v2';
  try { const c = JSON.parse(localStorage.getItem(KEY) || 'null'); if (c && Date.now() - c.t < 864e5) return c.d; } catch (e) {}
  const save = d => { try { localStorage.setItem(KEY, JSON.stringify({ t: Date.now(), d })); } catch (e) {} return d; };
  const ok = d => { if (!d.elements || !d.elements.length) throw new Error('empty'); return d; };
  // race our cached backend against the public mirrors, first good answer wins
  return save(await Promise.any([getJSON('/api/den-osm', 60000).then(ok), ...MIRRORS.map(u => getJSON(u + '?data=' + encodeURIComponent(DQ), 60000).then(ok))]));
}
function parseOSM(d) {
  const out = { runways: [], taxiways: [], aprons: [], buildings: [], rails: [], roads: [], parking: [], water: [] };
  const pts = g => (g || []).filter(Boolean).map(p => [p.lat, p.lon]);
  for (const el of d.elements || []) {
    const t = el.tags || {};
    if (el.type === 'relation') {
      for (const m of el.members || []) if (m.type === 'way' && m.role !== 'inner' && m.geometry) {
        const g = pts(m.geometry); if (g.length > 2) (t.aeroway === 'terminal' ? out.buildings : out.aprons).push({ pts: g, tags: t, area: true });
      }
      continue;
    }
    const g = pts(el.geometry); if (g.length < 2) continue;
    const a = t.aeroway, w = parseFloat(t.width);
    if (a === 'runway') out.runways.push({ pts: g, ref: t.ref || '', width: w || 46 });
    else if (a === 'taxiway' || a === 'taxilane') out.taxiways.push({ pts: g, ref: t.ref || '', width: w || (a === 'taxilane' ? 14 : 23) });
    else if (a === 'apron' || a === 'stopway' || a === 'helipad') out.aprons.push({ pts: g });
    else if (t.building || a === 'terminal' || a === 'hangar') out.buildings.push({ pts: g, tags: t });
    else if (t.railway) out.rails.push({ pts: g, nodes: el.nodes || [], tunnel: t.tunnel === 'yes' || t.layer < 0, name: t.name || '' });
    else if (t.highway) out.roads.push({ pts: g, kind: t.highway });
    else if (t.amenity === 'parking') out.parking.push({ pts: g });
    else if (t.natural === 'water') out.water.push({ pts: g });
  }
  return out;
}

/* ---------- painted ground ---------- */
function paintGround(osm) {
  const W = MOBILE ? 2048 : 4096, H = Math.round(W * WD / WW), mpp = WW / W;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const c = cv.getContext('2d');
  const px = ([lat, lon]) => { const [x, z] = toXZ(lat, lon); return [(x - WX0) / mpp, (z - WZ0) / mpp]; };
  const path = (p, close) => { c.beginPath(); p.forEach((q, i) => { const [x, y] = px(q); i ? c.lineTo(x, y) : c.moveTo(x, y); }); if (close) c.closePath(); };
  // prairie, mottled like dry winter grass
  c.fillStyle = '#c9bd92'; c.fillRect(0, 0, W, H);
  for (let i = 0; i < (MOBILE ? 9000 : 26000); i++) { const r = 2 + rnd() * 14; c.fillStyle = rnd() < .5 ? 'rgba(141,138,86,.22)' : 'rgba(214,201,160,.25)'; c.beginPath(); c.ellipse(rnd() * W, rnd() * H, r * 1.8, r, rnd() * 3, 0, 7); c.fill(); }
  c.fillStyle = '#8fa6b8'; for (const w of osm.water) { path(w.pts, true); c.fill(); }
  c.fillStyle = '#a9aeb3'; for (const p of osm.parking) { path(p.pts, true); c.fill(); }
  c.lineCap = c.lineJoin = 'round';
  for (const r of osm.roads) { const big = /motorway|trunk/.test(r.kind); path(r.pts); c.strokeStyle = '#7b8088'; c.lineWidth = (big ? 26 : 14) / mpp; c.stroke(); c.strokeStyle = '#8d9299'; c.lineWidth = (big ? 20 : 10) / mpp; c.stroke(); }
  // aprons: warm concrete with a seam grid
  for (const a of osm.aprons) { path(a.pts, true); c.fillStyle = '#d9c9a7'; c.fill(); c.strokeStyle = 'rgba(120,100,70,.35)'; c.lineWidth = 1; c.stroke(); }
  // grass shoulders around paved surfaces
  c.strokeStyle = '#8e9a5e';
  for (const r of osm.runways) { path(r.pts); c.lineWidth = (r.width + 90) / mpp; c.stroke(); }
  for (const t of osm.taxiways) { path(t.pts); c.lineWidth = (t.width + 40) / mpp; c.stroke(); }
  for (const r of osm.runways) { path(r.pts); c.lineWidth = (r.width + 24) / mpp; c.strokeStyle = '#cdbf9b'; c.stroke(); }
  for (const t of osm.taxiways) { path(t.pts); c.lineWidth = (t.width + 10) / mpp; c.strokeStyle = '#cdbf9b'; c.stroke(); }
  for (const t of osm.taxiways) { path(t.pts); c.lineWidth = t.width / mpp; c.strokeStyle = '#4d525a'; c.stroke(); }
  c.setLineDash([]);
  for (const t of osm.taxiways) { path(t.pts); c.lineWidth = Math.max(.8, .9 / mpp); c.strokeStyle = '#f0bf2c'; c.stroke(); }
  for (const r of osm.runways) {
    path(r.pts); c.lineCap = 'butt'; c.lineWidth = r.width / mpp; c.strokeStyle = '#3c4149'; c.stroke();
    c.setLineDash([36 / mpp, 24 / mpp]); c.lineWidth = Math.max(1, 1.2 / mpp); c.strokeStyle = '#f4f4f0'; c.stroke(); c.setLineDash([]);
    // threshold piano keys
    const A = px(r.pts[0]), Z = px(r.pts[r.pts.length - 1]), dx = Z[0] - A[0], dy = Z[1] - A[1], L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L;
    for (const [P, s] of [[A, 1], [Z, -1]]) for (let k = -6; k <= 6; k++) {
      if (!k) continue; const o = k * r.width / 15 / mpp, x0 = P[0] - uy * o + ux * s * 8 / mpp, y0 = P[1] + ux * o + uy * s * 8 / mpp;
      c.beginPath(); c.moveTo(x0, y0); c.lineTo(x0 + ux * s * 45 / mpp, y0 + uy * s * 45 / mpp); c.lineWidth = Math.max(.8, r.width / 30 / mpp); c.strokeStyle = '#f4f4f0'; c.stroke();
    }
    c.lineCap = 'round';
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return t;
}
function buildGround(tex) {
  const far = new THREE.Mesh(new THREE.PlaneGeometry(160000, 160000), new THREE.MeshLambertMaterial({ color: '#c9bd92' }));
  far.rotation.x = -Math.PI / 2; far.position.y = -1; far.receiveShadow = true; scene.add(far);
  const g = new THREE.Mesh(new THREE.PlaneGeometry(WW, WD), new THREE.MeshLambertMaterial({ map: tex }));
  g.rotation.x = -Math.PI / 2; g.position.set(WX0 + WW / 2, 0, WZ0 + WD / 2); g.receiveShadow = true; g.name = 'ground'; scene.add(g);
}

/* ---------- buildings + the tent roof ---------- */
const wallMat = new THREE.MeshLambertMaterial({ color: '#d8d2c6', emissive: '#000' }), roofMat = new THREE.MeshLambertMaterial({ color: '#c9ccd1' });
const glassMat = new THREE.MeshLambertMaterial({ color: '#7f97ad', emissive: '#000' });
function buildBuildings(osm) {
  let terminal = null, best = 0;
  for (const b of osm.buildings) {
    const P = b.pts.map(([lat, lon]) => toXZ(lat, lon)); if (P.length < 4) continue;
    const t = b.tags || {}, name = t.name || '';
    let area = 0; for (let i = 1; i < P.length; i++) area += P[i - 1][0] * P[i][1] - P[i][0] * P[i - 1][1]; area = Math.abs(area / 2);
    const [cx, cz] = P.reduce((a, p) => [a[0] + p[0] / P.length, a[1] + p[1] / P.length], [0, 0]);
    const [tx, tz] = toXZ(39.8494, -104.6738);
    if (/jeppesen|great hall/i.test(name) || (Math.hypot(cx - tx, cz - tz) < 250 && area > best)) { best = area; terminal = { P, area }; }
    const lv = parseFloat(t['building:levels']) || 0, h0 = parseFloat(t.height) || (lv ? lv * 4 : (t.aeroway === 'hangar' || t.building === 'hangar' ? 22 : t.building === 'parking' ? 16 : area > 20000 ? 18 : 9));
    const h = Math.min(h0, 90);
    const shape = new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z)));
    const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false }); g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, [roofMat, /concourse|terminal/i.test(name) || t.aeroway === 'terminal' ? glassMat : wallMat]); m.castShadow = m.receiveShadow = true; scene.add(m);
  }
  if (terminal) addTentRoof(terminal.P);
  else { const [x, z] = toXZ(39.8494, -104.6738); addTentRoof([[x - 300, z - 75], [x + 300, z - 75], [x + 300, z + 75], [x - 300, z + 75]]); }
}
function addTentRoof(P) {
  // principal axis from the longest edge; two rows of white fabric peaks along it
  let bi = 1, bl = 0; for (let i = 1; i < P.length; i++) { const l = Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]); if (l > bl) { bl = l; bi = i; } }
  const ux = (P[bi][0] - P[bi - 1][0]) / bl, uz = (P[bi][1] - P[bi - 1][1]) / bl, vx = -uz, vz = ux;
  const [cx, cz] = P.reduce((a, p) => [a[0] + p[0] / P.length, a[1] + p[1] / P.length], [0, 0]);
  let lo = 1e9, hi = -1e9, wl = 1e9, wh = -1e9; for (const [x, z] of P) { const u = (x - cx) * ux + (z - cz) * uz, v = (x - cx) * vx + (z - cz) * vz; lo = Math.min(lo, u); hi = Math.max(hi, u); wl = Math.min(wl, v); wh = Math.max(wh, v); }
  const len = Math.min(hi - lo, 1100), wid = Math.min(wh - wl, 260), n = 17;
  const tent = new THREE.ConeGeometry(1, 1, 4, 1, true); tent.rotateY(Math.PI / 4); tent.translate(0, .5, 0);
  const mat = new THREE.MeshLambertMaterial({ color: '#fbfbf8', side: THREE.DoubleSide, emissive: '#000' }); S.tentMat = mat;
  const mesh = new THREE.InstancedMesh(tent, mat, n * 2), m = new THREE.Matrix4(), q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(ux, uz)), s = new THREE.Vector3(), p = new THREE.Vector3();
  for (let i = 0; i < n; i++) for (let r = 0; r < 2; r++) {
    const u = (lo + (hi - lo - len) / 2) + (i + .5) * len / n, v = (r - .5) * wid * .45;
    p.set(cx + ux * u + vx * v, 18, cz + uz * u + vz * v); s.set(len / n * .62, 34, wid * .32);
    m.compose(p, q, s); mesh.setMatrixAt(i * 2 + r, m);
  }
  mesh.castShadow = true; scene.add(mesh);
  const [tx, tz] = [cx, cz]; addLabel('Jeppesen Terminal', 'term', new THREE.Vector3(tx, 70, tz));
}

/* ---------- lights (on at night) ---------- */
function buildLights(osm) {
  const edge = [], center = [];
  for (const r of osm.runways) {
    const P = r.pts.map(([a, b]) => toXZ(a, b));
    for (let i = 1; i < P.length; i++) {
      const [ax, az] = P[i - 1], [bx, bz] = P[i], L = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / L, uz = (bz - az) / L, h = r.width / 2 + 2;
      for (let s = 0; s < L; s += 60) for (const sg of [1, -1]) edge.push(ax + ux * s - uz * h * sg, 1, az + uz * s + ux * h * sg);
    }
  }
  for (const t of osm.taxiways) {
    const P = t.pts.map(([a, b]) => toXZ(a, b));
    for (let i = 1; i < P.length; i++) { const [ax, az] = P[i - 1], [bx, bz] = P[i], L = Math.hypot(bx - ax, bz - az); for (let s = 0; s < L; s += 30) center.push(ax + (bx - ax) * s / L, 1, az + (bz - az) * s / L); }
    if (center.length > 90000) break;
  }
  const pts = (arr, color, size) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); const m = new THREE.Points(g, new THREE.PointsMaterial({ color, size, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false })); scene.add(m); return m; };
  S.lights = [pts(edge, '#fff6d8', MOBILE ? 2.2 : 2.6), pts(center, '#4cff8a', MOBILE ? 1.6 : 1.9)];
}

/* ---------- runway labels ---------- */
function runwayLabels(osm) {
  for (const r of osm.runways) {
    const parts = (r.ref || '').split('/'); if (parts.length !== 2) continue;
    const A = toXZ(...r.pts[0]), Z = toXZ(...r.pts[r.pts.length - 1]);
    const hdg = (Math.atan2(Z[0] - A[0], -(Z[1] - A[1])) * 180 / Math.PI + 360) % 360; // A -> Z true heading
    const d1 = parseInt(parts[0]) * 10, aIsFirst = Math.abs(((hdg - d1 + 540) % 360) - 180) < 90;
    const [na, nz] = aIsFirst ? parts : [parts[1], parts[0]];
    addLabel(na, 'rwy', new THREE.Vector3(A[0], 6, A[1])); addLabel(nz, 'rwy', new THREE.Vector3(Z[0], 6, Z[1]));
  }
}

/* ---------- rail ---------- */
function buildRail(osm) {
  const mat = new THREE.LineBasicMaterial({ color: '#5c5047' });
  for (const r of osm.rails) {
    const P = r.pts.map(([a, b]) => { const [x, z] = toXZ(a, b); return new THREE.Vector3(x, 1.5, z); });
    if (!r.tunnel) scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(P), mat));
    S.rails.push({ P, tunnel: r.tunnel });
  }
}
const carGeo = new THREE.BoxGeometry(3.2, 4.6, 26), carMat = new THREE.MeshLambertMaterial({ color: '#e9ecef', emissive: '#000' }), stripeMat = new THREE.MeshLambertMaterial({ color: '#5b2c86' });
function updateTrains(list) {
  const seen = new Set();
  for (const v of list) {
    const id = String(v.id); seen.add(id);
    let tr = S.trains.get(id);
    if (!tr) {
      tr = { cars: [], label: addLabel('A Line', 'train', null, () => selectTrain(tr)) };
      for (let i = 0; i < 4; i++) { const g = new THREE.Group(), body = new THREE.Mesh(carGeo, carMat), st = new THREE.Mesh(new THREE.BoxGeometry(3.3, .8, 26), stripeMat); st.position.y = -.6; g.add(body, st); body.castShadow = true; scene.add(g); tr.cars.push(g); }
      S.trains.set(id, tr);
    }
    const [x, z] = toXZ(v.lat, v.lon); tr.data = v; tr.target = new THREE.Vector3(x, 3, z);
    if (!tr.pos) tr.pos = tr.target.clone();
    if (v.bearing != null) tr.bearing = v.bearing;
  }
  for (const [id, tr] of S.trains) if (!seen.has(id)) { tr.cars.forEach(c => scene.remove(c)); tr.label.el.remove(); S.labels = S.labels.filter(l => l !== tr.label); S.trains.delete(id); }
}

/* ---------- planes ---------- */
const geoCache = {};
function planeMesh(len, al) {
  const k = len + '|' + (al ? al.code : '-');
  const body = new THREE.MeshLambertMaterial({ color: al ? al.body : '#e8eaed' }), tail = new THREE.MeshLambertMaterial({ color: al ? al.tail : '#8a929c' }), belly = new THREE.MeshLambertMaterial({ color: al && al.belly ? al.belly : (al ? al.body : '#e8eaed') }), grey = new THREE.MeshLambertMaterial({ color: '#b9c0c8' });
  const g = new THREE.Group(), L = len, r = L * (len < 15 ? .07 : .055);
  const fus = new THREE.Mesh(new THREE.CylinderGeometry(r, r * .8, L * .86, 10), body); fus.rotation.x = Math.PI / 2; g.add(fus);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), body); nose.scale.z = 1.8; nose.position.z = L * .43; g.add(nose);
  const bel = new THREE.Mesh(new THREE.BoxGeometry(r * 1.4, r * .5, L * .7), belly); bel.position.y = -r * .62; g.add(bel);
  const span = L * (len < 15 ? 1.15 : .95);
  const wing = new THREE.Shape([new THREE.Vector2(0, L * .09), new THREE.Vector2(span / 2, -L * .08), new THREE.Vector2(span / 2, -L * .14), new THREE.Vector2(0, -L * .09), new THREE.Vector2(-span / 2, -L * .14), new THREE.Vector2(-span / 2, -L * .08)]);
  const wg = new THREE.ExtrudeGeometry(wing, { depth: L * .012, bevelEnabled: false }); wg.rotateX(Math.PI / 2);
  const w = new THREE.Mesh(wg, grey); w.position.y = -r * .3; w.position.z = L * .02; g.add(w);
  const st = new THREE.Mesh(new THREE.BoxGeometry(L * .34, L * .01, L * .08), grey); st.position.set(0, r * .2, -L * .4); g.add(st);
  const f = new THREE.Mesh(new THREE.BoxGeometry(L * .014, L * .18, L * .13), tail); f.position.set(0, r + L * .07, -L * .38); f.rotation.x = -.35; g.add(f);
  if (len >= 20) for (const sx of [-1, 1]) { const e = new THREE.Mesh(new THREE.CylinderGeometry(r * .42, r * .42, L * .1, 8), grey); e.rotation.x = Math.PI / 2; e.position.set(sx * span * .2, -r * .95, L * .1); g.add(e); }
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(r * .45, 6, 4), new THREE.MeshBasicMaterial({ color: '#ff3030' })); beacon.position.y = r * 1.05; g.add(beacon); g.userData.beacon = beacon;
  g.scale.setScalar(PLANE_SCALE);
  return g;
}
function statusOf(p) {
  const a = p.data;
  if (a.alt === 'ground') return a.gs > 40 ? 'Rolling on the runway' : a.gs > 3 ? 'Taxiing' : 'Parked';
  const agl = (a.alt || 0) - FIELD_FT, dist = Math.hypot(p.x, p.z);
  if (a.vr < -300 && agl < 9000 && dist < 40000) return 'On approach';
  if (a.vr > 300 && agl < 12000) return 'Departing';
  return 'Overhead';
}
function updatePlanes(ac, now) {
  const seen = new Set();
  for (const a of ac) {
    if (!a.hex) continue; seen.add(a.hex);
    let p = S.planes.get(a.hex);
    const al = airlineOf(a.flight);
    if (!p) {
      const len = sizeOf(a); p = { mesh: planeMesh(len, al), len, ox: 0, oz: 0, oy: 0 };
      scene.add(p.mesh); S.planes.set(a.hex, p);
      p.label = addLabel(a.flight || a.reg || a.hex.toUpperCase(), 'plane', null, () => selectPlane(p));
      if (al && !S.seen.has(al.code)) { S.seen.add(al.code); try { localStorage.setItem('tinyden-seen', JSON.stringify([...S.seen])); } catch (e) {} }
    }
    const [x, z] = toXZ(a.lat, a.lon), y = a.alt === 'ground' ? 0 : Math.max(0, ((a.alt ?? FIELD_FT) - FIELD_FT) * .3048);
    // dead-reckon the fix forward by its age, then blend from where the plane is drawn
    const gs = (a.gs || 0) * .5144, tr = (a.track ?? p.track ?? 0) * Math.PI / 180, age = Math.min(a.seen || 0, 10);
    const fx = x + Math.sin(tr) * gs * age, fz = z - Math.cos(tr) * gs * age, fy = y + (a.alt === 'ground' ? 0 : (a.vr || 0) * .00508 * age);
    if (p.x !== undefined) { p.ox += p.x - fx; p.oz += p.z - fz; p.oy += p.y - fy; }
    if (Math.hypot(p.ox, p.oz) > 3000) { p.ox = p.oz = p.oy = 0; }
    p.x = fx; p.z = fz; p.y = fy; p.track = a.track ?? p.track ?? 0; p.gs = gs; p.vr = a.alt === 'ground' ? 0 : (a.vr || 0) * .00508; p.ground = a.alt === 'ground';
    p.data = a; p.al = al; p.t = now; p.label.el.textContent = a.flight || a.reg || a.hex.toUpperCase();
  }
  for (const [hex, p] of S.planes) if (!seen.has(hex) && now - p.t > 45000) removePlane(hex, p);
}
function removePlane(hex, p) { scene.remove(p.mesh); p.label.el.remove(); S.labels = S.labels.filter(l => l !== p.label); S.planes.delete(hex); if (S.follow === p) setFollow(null); }

/* ---------- labels ---------- */
function addLabel(text, cls, pos, onTap) {
  const el = document.createElement('button'); el.type = 'button'; el.className = 'lbl ' + cls; el.textContent = text;
  if (onTap) el.addEventListener('click', e => { e.stopPropagation(); onTap(); }); else el.tabIndex = -1;
  $('labels').appendChild(el); const L = { el, cls, pos: pos ? pos.clone() : new THREE.Vector3(), visible: true }; S.labels.push(L); return L;
}
const vt = new THREE.Vector3();
function placeLabels() {
  const w = innerWidth, h = innerHeight, dist = camera.position.distanceTo(controls.target);
  for (const L of S.labels) {
    let show = S.labelsOn && L.visible;
    if (L.cls === 'rwy' && dist > 16000) show = false;
    if (L.cls.startsWith('plane gnd') && dist > 9000) show = false;
    if (show) { vt.copy(L.pos).project(camera); if (vt.z > 1 || Math.abs(vt.x) > 1.05 || Math.abs(vt.y) > 1.05) show = false; }
    if (!show) { if (L.el.style.display !== 'none') L.el.style.display = 'none'; continue; }
    L.el.style.display = ''; L.el.style.transform = `translate(${((vt.x + 1) / 2 * w).toFixed(1)}px,${((1 - vt.y) / 2 * h).toFixed(1)}px) translate(-50%,-140%)`;
  }
}

/* ---------- cards ---------- */
function openCard(html) { $('card').innerHTML = `<button class="x" id="cardx" aria-label="Close">×</button>${html}`; $('card').hidden = false; $('cardx').onclick = closeCard; }
function closeCard() { $('card').hidden = true; S.selected = null; }
function selectPlane(p) { S.selected = p; renderPlaneCard(); }
function renderPlaneCard() {
  const p = S.selected; if (!p || !p.data || $('card').hidden && S.selected !== p) return;
  const a = p.data, al = p.al;
  openCard(`<h2>${esc(a.flight || a.reg || a.hex.toUpperCase())}</h2><p class="sub">${al ? esc(al.name) + ' · ' : ''}${esc(a.type || 'Unknown type')}${a.reg ? ' · ' + esc(a.reg) : ''} <span class="tag">live</span></p>
  <dl><dt>Status</dt><dd>${esc(statusOf(p))}</dd>
  <dt>Altitude</dt><dd>${a.alt === 'ground' ? 'On the ground' : Math.round(a.alt).toLocaleString() + ' ft'}</dd>
  <dt>Speed</dt><dd>${a.gs != null ? Math.round(a.gs) + ' kt' : '–'}</dd>
  ${a.alt !== 'ground' && a.vr ? `<dt>Climb</dt><dd>${a.vr > 0 ? '+' : ''}${Math.round(a.vr).toLocaleString()} ft/min</dd>` : ''}
  <dt>Heading</dt><dd>${a.track != null ? Math.round(a.track) + '°' : '–'}</dd></dl>
  <div class="row2"><button class="btn" id="followThis">${S.follow === p ? 'Stop following' : 'Follow'}</button>${a.flight ? `<a class="btn" href="https://www.flightaware.com/live/flight/${encodeURIComponent(a.flight)}" target="_blank" rel="noopener">FlightAware</a>` : ''}</div>`);
  $('followThis').onclick = () => { setFollow(S.follow === p ? null : p); renderPlaneCard(); };
}
function selectTrain(tr) {
  S.selected = null; const v = tr.data || {};
  openCard(`<h2>A Line ${esc(v.id)}</h2><p class="sub">RTD commuter rail · Union Station ↔ Denver Airport <span class="tag">live</span></p>
  <dl><dt>Heading</dt><dd>${v.dir === 1 ? 'Toward Union Station' : v.dir === 0 ? 'Toward the airport' : '–'}</dd><dt>Speed</dt><dd>${v.speed != null ? Math.round(v.speed * 2.237) + ' mph' : '–'}</dd>
  <dt>Updated</dt><dd>${v.ts ? new Date(v.ts).toLocaleTimeString('en-US', { timeZone: 'America/Denver', hour: 'numeric', minute: '2-digit' }) : '–'}</dd></dl>`);
}
function setFollow(p) { S.follow = p; $('followBtn').setAttribute('aria-pressed', !!p); }
$('followBtn').onclick = () => {
  if (S.follow) return setFollow(null);
  const list = [...S.planes.values()]; const pick = list.find(p => statusOf(p) === 'On approach') || list.find(p => statusOf(p) === 'Departing') || list.find(p => statusOf(p) === 'Taxiing') || list[0];
  if (pick) { setFollow(pick); selectPlane(pick); }
};
let down = null;
renderer.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', e => {
  if (!down) return; const moved = Math.hypot(e.clientX - down[0], e.clientY - down[1]);
  if (moved > 6) { if (S.follow) setFollow(null); return; }
  let best = null, bd = MOBILE ? 30 : 20;
  for (const p of S.planes.values()) { vt.copy(p.mesh.position).project(camera); if (vt.z > 1) continue; const d = Math.hypot((vt.x + 1) / 2 * innerWidth - e.clientX, (1 - vt.y) / 2 * innerHeight - e.clientY); if (d < bd) { bd = d; best = p; } }
  if (best) selectPlane(best); else if (!$('card').hidden) closeCard();
});

/* ---------- sky + sun ---------- */
function sunPos(date) {
  const rad = Math.PI / 180, d = date / 864e5 + 2440587.5 - 2451545, g = (357.529 + .98560028 * d) * rad, q = 280.459 + .98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + .02 * Math.sin(2 * g)) * rad, e = (23.439 - .00000036 * d) * rad, ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
  const ha = ((18.697374558 + 24.06570982441908 * d) % 24 * 15 + O.lon) * rad - ra, la = O.lat * rad;
  return { el: Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha)), az: Math.atan2(-Math.sin(ha), Math.tan(dec) * Math.cos(la) - Math.sin(la) * Math.cos(ha)) };
}
const cDay = new THREE.Color('#cfe0f2'), cNight = new THREE.Color('#0b1330'), cDusk = new THREE.Color('#f0b483');
let night = 0;
function updateSky() {
  const { el, az } = sunPos(new Date()), d = 40000;
  sun.position.set(controls.target.x + Math.sin(az) * Math.cos(el) * d, Math.max(1500, Math.sin(el) * d), controls.target.z - Math.cos(az) * Math.cos(el) * d); sun.target.position.copy(controls.target);
  const day = THREE.MathUtils.smoothstep(el, -.1, .12), dusk = Math.max(0, 1 - Math.abs(el - .02) / .14);
  const m = S.wx && S.wx.metar, cover = m ? Math.max(0, ...m.clouds.map(c => ({ FEW: .2, SCT: .4, BKN: .7, OVC: 1, OVX: 1 }[c.cover] || 0))) : .2;
  sun.intensity = 2.8 * day * (1 - cover * .55); hemi.intensity = .3 + 1.3 * day;
  const bg = cNight.clone().lerp(cDay, day).lerp(cDusk, dusk * .45); if (cover > .6 && day > .5) bg.lerp(new THREE.Color('#d6dce3'), (cover - .6) * 1.5);
  scene.background.copy(bg); scene.fog.color.copy(bg);
  // real visibility from the METAR (statute miles, "10+" = clear); fog is applied relative to the camera in frame()
  S.vis = m && m.visib != null ? Math.min(10, parseFloat(String(m.visib).replace('+', '')) || 10) : 10;
  S.precip = m ? (/SN|SG|PL/.test(m.wx) ? 'snow' : /RA|DZ/.test(m.wx) ? 'rain' : null) : null;
  $('clouds').style.opacity = S.vis >= 7 ? .25 : S.vis >= 3 ? .6 : 1;
  night = 1 - day;
  if (S.lights) S.lights.forEach(l => l.material.opacity = night);
  glassMat.emissive.set('#ffcf7a').multiplyScalar(night * .45); wallMat.emissive.set('#ffb44a').multiplyScalar(night * .12); carMat.emissive.set('#ffd27a').multiplyScalar(night * .3);
  if (S.tentMat) S.tentMat.emissive.set('#fff0d0').multiplyScalar(night * .5);
  document.body.classList.toggle('night', night > .5);
}

/* ---------- precipitation ---------- */
const PN = MOBILE ? 1500 : 3500, precipGeo = new THREE.BufferGeometry(), pp = new Float32Array(PN * 3);
for (let i = 0; i < PN; i++) { pp[i * 3] = (Math.random() - .5) * 9000; pp[i * 3 + 1] = Math.random() * 2500; pp[i * 3 + 2] = (Math.random() - .5) * 9000; }
precipGeo.setAttribute('position', new THREE.BufferAttribute(pp, 3));
const precip = new THREE.Points(precipGeo, new THREE.PointsMaterial({ color: '#ffffff', size: 2, sizeAttenuation: false, transparent: true, depthWrite: false }));
precip.frustumCulled = false; precip.visible = false; scene.add(precip);

/* ---------- loop ---------- */
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
let last = performance.now(), slow = 0;
function frame(now) {
  const dt = Math.min(.1, (now - last) / 1000); last = now; slow += dt;
  if (slow > 1) { slow = 0; updateSky(); updateHud(); if (S.selected && !$('card').hidden) renderPlaneCard(); if (!$('menu').hidden) renderMenu(); }
  const k = Math.exp(-dt / 1.6), blink = (now % 1200) < 140;
  for (const p of S.planes.values()) {
    const tr = p.track * Math.PI / 180;
    p.x += Math.sin(tr) * p.gs * dt; p.z -= Math.cos(tr) * p.gs * dt; p.y = Math.max(0, p.y + p.vr * dt);
    p.ox *= k; p.oz *= k; p.oy *= k;
    const y = Math.max(0, p.y + p.oy) + (p.ground ? p.len * .1 * PLANE_SCALE : 0) + 1;
    p.mesh.position.set(p.x + p.ox, y, p.z + p.oz);
    p.mesh.rotation.order = 'YXZ'; p.mesh.rotation.y = Math.PI - tr; p.mesh.rotation.x = p.ground ? 0 : -Math.atan2(p.vr, Math.max(40, p.gs)) * .9;
    p.mesh.userData.beacon.visible = blink;
    p.label.pos.copy(p.mesh.position); p.label.pos.y += p.len * PLANE_SCALE * .5 + 8;
    const cls = 'lbl plane' + (p.ground ? ' gnd' : ''); if (p.label.el.className !== cls) { p.label.el.className = cls; p.label.cls = cls.slice(4); }
  }
  for (const tr of S.trains.values()) {
    if (!tr.target) continue; tr.pos.lerp(tr.target, Math.min(1, dt * .5));
    const b = (tr.bearing || 0) * Math.PI / 180, dx = Math.sin(b), dz = -Math.cos(b);
    tr.cars.forEach((c, i) => { c.position.set(tr.pos.x - dx * i * 27, 3, tr.pos.z - dz * i * 27); c.rotation.y = Math.PI - b; });
    tr.label.pos.set(tr.pos.x, 16, tr.pos.z);
  }
  if (S.follow) { const p = S.follow.mesh.position, off = camera.position.clone().sub(controls.target); controls.target.lerp(p, Math.min(1, dt * 2.5)); camera.position.copy(controls.target).add(off.setLength(THREE.MathUtils.lerp(off.length(), 1800, Math.min(1, dt)))); }
  // fog from the real visibility: a clear day leaves the whole airport sharp, haze and fog close in
  const camD = camera.position.distanceTo(controls.target), vm = (S.vis ?? 10) * 1609;
  scene.fog.near = camD * .6 + vm * .9; scene.fog.far = camD + vm * 3.2;
  // falling snow or rain when the METAR reports it
  precip.visible = !!S.precip;
  if (S.precip) {
    const arr = precipGeo.attributes.position.array, fall = S.precip === 'snow' ? 70 : 400;
    for (let i = 1; i < arr.length; i += 3) { arr[i] -= fall * dt; if (arr[i] < 0) arr[i] += 2500; }
    precip.position.set(controls.target.x, 0, controls.target.z); precip.material.size = S.precip === 'snow' ? 2.2 : 1.2; precip.material.opacity = S.precip === 'snow' ? .85 : .45;
    precipGeo.attributes.position.needsUpdate = true;
  }
  controls.update(); renderer.render(scene, camera); placeLabels();
  requestAnimationFrame(frame);
}
function updateHud() {
  const p = {}; for (const x of new Intl.DateTimeFormat('en-US', { timeZone: 'America/Denver', weekday: 'short', hour: 'numeric', minute: '2-digit' }).formatToParts(new Date())) p[x.type] = x.value;
  const m = S.wx && S.wx.metar;
  $('hud').innerHTML = `<b>${p.weekday} ${p.hour}:${p.minute} ${p.dayPeriod || ''}</b> MT · ${S.planes.size} planes${m ? ` · ${Math.round(m.temp * 9 / 5 + 32)}°F${m.cat ? ' ' + esc(m.cat) : ''}` : ''}`;
}
function renderMenu() {
  const m = S.wx && S.wx.metar, atis = S.wx && S.wx.atis;
  const list = [...S.planes.values()].map(p => ({ p, s: statusOf(p) })).sort((a, b) => ['On approach', 'Departing', 'Rolling on the runway', 'Taxiing', 'Overhead', 'Parked'].indexOf(a.s) - ['On approach', 'Departing', 'Rolling on the runway', 'Taxiing', 'Overhead', 'Parked'].indexOf(b.s));
  const sw = c => `<i class="swatch" style="background:${c}"></i>`;
  $('menuBody').innerHTML = `
  <section><h3>Airport <span class="tag">${m ? 'live' : S.errors.wx ? 'unavailable' : 'loading'}</span></h3>
   ${m ? `<dl><dt>Conditions</dt><dd>${esc(m.cat || '')} ${Math.round(m.temp * 9 / 5 + 32)}°F</dd><dt>Wind</dt><dd>${m.wdir === 'VRB' ? 'Variable' : esc(m.wdir) + '°'} at ${esc(m.wspd)} kt${m.wgst ? ', gusts ' + esc(m.wgst) : ''}</dd><dt>Visibility</dt><dd>${esc(m.visib)} mi</dd>${m.wx ? `<dt>Weather</dt><dd>${esc(m.wx)}</dd>` : ''}</dl><p class="fine">${esc(m.raw)}</p>` : ''}
   ${atis ? atis.map(a => `<p class="fine"><b>${esc(a.type === 'arr' ? 'Arrival ATIS' : a.type === 'dep' ? 'Departure ATIS' : 'ATIS')} ${esc(a.code)}</b> ${esc(a.text)}</p>`).join('') : ''}</section>
  <section><h3>Flights <span class="tag">${S.errors.ac ? 'unavailable' : 'live'}</span></h3>
   ${list.length ? list.slice(0, 40).map(({ p, s }) => `<button class="row" data-hex="${esc(p.data.hex)}"><b>${p.al ? sw(p.al.tail) : sw('#8a929c')}${esc(p.data.flight || p.data.reg || p.data.hex)}</b><span>${esc(s)}${p.data.type ? ' · ' + esc(p.data.type) : ''}</span></button>`).join('') : `<p>${S.errors.ac ? 'Could not reach the ADS-B networks.' : 'Waiting for aircraft…'}</p>`}</section>
  <section><h3>A Line <span class="tag">${S.errors.aline ? 'unavailable' : 'live'}</span></h3><p class="fine">${S.trains.size ? `${S.trains.size} train${S.trains.size > 1 ? 's' : ''} near the airport right now.` : 'No A Line train on this map right now. They run about every 15 minutes between Union Station and the airport.'}</p></section>
  <section><h3>Collection</h3><p class="fine">Airlines you've spotted here: ${S.seen.size} of ${Object.keys(AL).length}.</p>
   <div class="eggs">${Object.entries(AL).map(([k, v]) => `<div class="${S.seen.has(k) ? '' : 'no'}">${S.seen.has(k) ? sw(v[2]) + esc(v[0]) : '·'}</div>`).join('')}</div></section>
  <section><h3>More tiny places</h3><a class="row" href="/"><b>Tiny Winter Park</b><span>→</span></a></section>
  <section><h3>About</h3><p class="fine">Planes: community ADS-B (adsb.fi, airplanes.live, adsb.lol). A Line: RTD GTFS-realtime. Weather: aviationweather.gov; ATIS via datis.clowd.io. Layout © OpenStreetMap contributors. Planes are drawn ${PLANE_SCALE}× size so you can see them; paint colors are simplified.</p></section>`;
  $('menuBody').querySelectorAll('[data-hex]').forEach(b => b.onclick = () => { const p = S.planes.get(b.dataset.hex); if (p) { setFollow(p); selectPlane(p); $('menu').hidden = true; } });
}
$('menuBtn').onclick = () => { const open = $('menu').hidden; $('menu').hidden = !open; if (open) renderMenu(); };
$('menuClose').onclick = () => { $('menu').hidden = true; };
$('lblBtn').onclick = () => { S.labelsOn = !S.labelsOn; $('lblBtn').setAttribute('aria-pressed', S.labelsOn); };
$('homeBtn').onclick = () => { setFollow(null); home(); };
function home() { const [x, z] = toXZ(39.853, -104.676); controls.target.set(x, 0, z); camera.position.set(x - 2600, MOBILE ? 9000 : 6400, z + (MOBILE ? 7800 : 6000)); }

/* ---------- demo data (only with ?demo, or if the map can't load) ---------- */
function demoOSM() {
  const ll = (x, z) => [O.lat - z / M_LAT, O.lon + x / M_LON];
  const rw = (x0, z0, x1, z1, ref) => ({ pts: [ll(x0, z0), ll(x1, z1)], ref, width: 46 });
  const runways = [rw(-3800, -4200, -3800, 0, '16R/34L'), rw(-2900, -4300, -2900, -900, '16L/34R'), rw(3600, -3800, 3600, 400, '17L/35R'), rw(2700, -3800, 2700, -300, '17R/35L'), rw(-1600, -5600, 1900, -5600, '7/25'), rw(-1600, 3200, 1900, 3200, '8/26')];
  const taxiways = []; for (const x of [-3500, -3200, 3300, 3000]) taxiways.push({ pts: [ll(x, -4000), ll(x, 200)], width: 23 }); for (const z of [-2500, -1500, -500]) taxiways.push({ pts: [ll(-3500, z), ll(3300, z)], width: 23 });
  const aprons = [[-2000, -1300, 1600, 300]].map(([a, b, c, d]) => ({ pts: [ll(a, b), ll(c, b), ll(c, d), ll(a, d), ll(a, b)] }));
  const sq = (x, z, w, h) => [ll(x - w, z - h), ll(x + w, z - h), ll(x + w, z + h), ll(x - w, z + h), ll(x - w, z - h)];
  const [tx, tz] = toXZ(39.8494, -104.6738);
  const buildings = [{ pts: sq(tx, tz, 320, 80), tags: { name: 'Jeppesen Terminal' } }, ...[-700, -1200, -1700].map(dz => ({ pts: sq(tx, tz + dz, 900, 40), tags: { name: 'Concourse', building: 'yes' } }))];
  return { runways, taxiways, aprons, buildings, rails: [{ pts: [ll(-6000, 1200), ll(tx, tz + 250)], tunnel: false }], roads: [{ pts: [ll(-8000, 2000), ll(tx, tz + 400)], kind: 'motorway' }], parking: [], water: [] };
}
function demoTraffic() {
  const t = performance.now() / 1000, ac = [];
  const types = ['UAL1234', 'SWA2810', 'FFT3582', 'AAL817', 'DAL400', 'SKW5531', 'UAL9', 'SWA1327'];
  types.forEach((cs, i) => {
    const ph = (t / 90 + i / types.length) % 1, x = -3800 + (i % 2 ? 900 : 0), z = -9000 + ph * 9000, alt = FIELD_FT + Math.max(0, (1 - ph) * 3000 - 300);
    const [lat, lon] = [O.lat - z / M_LAT, O.lon + x / M_LON];
    ac.push({ hex: 'd' + i, flight: cs, type: i % 3 ? 'B738' : 'B789', lat, lon, alt: ph > .9 ? 'ground' : alt, gs: ph > .9 ? 18 : 150, track: 180, vr: -700, seen: 0 });
  });
  return ac;
}

/* ---------- boot ---------- */
async function boot() {
  status('Laying down runways…');
  const osmP = DEMO ? Promise.resolve(null) : loadOSM().then(parseOSM).catch(e => { console.warn('osm', e); return null; });
  // prairie + planes right away; the airport layout is painted in when the map data arrives
  const empty = { runways: [], taxiways: [], aprons: [], buildings: [], rails: [], roads: [], parking: [], water: [] };
  buildGround(paintGround(empty));
  home(); updateSky(); updateHud(); $('loading').hidden = true;
  requestAnimationFrame(frame);
  const pollAc = () => (DEMO ? Promise.resolve({ ac: demoTraffic() }) : getJSON('/api/aircraft', 9000)).then(d => { S.errors.ac = null; updatePlanes(d.ac, Date.now()); }).catch(e => { S.errors.ac = e.message; });
  const pollTrain = () => (DEMO ? Promise.resolve({ trains: [] }) : getJSON('/api/aline', 12000)).then(d => { S.errors.aline = null; updateTrains((d.trains || []).filter(v => { const [x, z] = toXZ(v.lat, v.lon); return x > WX0 - 4000 && x < WX1 && z > WZ0 && z < WZ1 + 4000; })); }).catch(e => { S.errors.aline = e.message; });
  const pollWx = () => (DEMO ? Promise.resolve(null) : getJSON('/api/den-wx', 12000)).then(d => { S.wx = d; S.errors.wx = null; }).catch(e => { S.errors.wx = e.message; });
  pollAc(); pollTrain(); pollWx();
  setInterval(pollAc, 4000); setInterval(pollTrain, 20000); setInterval(pollWx, 5 * 60e3);
  note(DEMO ? 'Demo airport and traffic' : 'Laying down runways…');
  let osm = await osmP;
  if (!osm || !osm.runways.length) { if (DEMO) osm = demoOSM(); else { note('Couldn\'t load the airport map right now. Reload to try again.'); return; } }
  const g = scene.getObjectByName('ground'); g.material.map.dispose(); g.material.map = paintGround(osm); g.material.needsUpdate = true;
  buildBuildings(osm); buildLights(osm); runwayLabels(osm); buildRail(osm); updateSky();
  note(DEMO ? 'Demo airport and traffic' : null);
}
window.__den = { S, camera, controls };
boot().catch(e => { console.error(e); status('Something went wrong: ' + e.message); });
