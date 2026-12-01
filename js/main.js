import * as THREE from 'three';
import { MapControls } from 'three/addons/MapControls.js';
import {
  CONFIG, ORIGIN, WORLD, toXZ, toLL, llFrac, xzFrac, loadDEM, loadForest, fakeDEM, loadImagery, loadOSM, parseOSM,
  LIFT_INFO, matchLift, loadTrains, loadWeather, loadLiftStatus, WX, isSnowCode, mountainNow, fmtH, sunPosition
} from './data.js';

const $ = id => document.getElementById(id);
const DEMO = new URLSearchParams(location.search).has('demo');
const MOBILE = matchMedia('(pointer:coarse)').matches || innerWidth < 700;
const BASE_E = 2700, EX = CONFIG.exaggeration;
const rnd = (a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; })(1129);
const hash = n => { n = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b); n ^= n >>> 13; n = Math.imul(n, 0xc2b2ae35); n ^= n >>> 16; return (n >>> 0) / 4294967296; };
const status = msg => { $('loading').textContent = msg; };

/* ---------- renderer, scene, camera ---------- */
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, MOBILE ? 1.6 : 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.08;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
$('stage').appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#cfdbe8');
scene.fog = new THREE.Fog('#dfe7f0', 7000, 17000);
const camera = new THREE.PerspectiveCamera(34, innerWidth / innerHeight, 20, 40000);
const controls = new MapControls(camera, renderer.domElement);
controls.enableDamping = true; controls.dampingFactor = .08;
controls.maxPolarAngle = 1.22; controls.minDistance = 250; controls.maxDistance = 14000;
controls.zoomSpeed = 1.2;
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

const hemi = new THREE.HemisphereLight('#c7dcff', '#eef3fb', 1.25); scene.add(hemi); // sky above, snow bounce below
const sun = new THREE.DirectionalLight('#fff4e0', 2.6);
sun.castShadow = true;
sun.shadow.mapSize.set(MOBILE ? 2048 : 4096, MOBILE ? 2048 : 4096);
Object.assign(sun.shadow.camera, { left: -5200, right: 5200, top: 5200, bottom: -5200, near: 100, far: 30000 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 2;
scene.add(sun, sun.target);

/* ---------- state ---------- */
const S = { dem: null, H: null, lifts: [], pistes: [], skiers: [], trains: new Map(), chains: [], weather: null, liveLifts: null, selected: null, labels: [], snowOn: true, labelsOn: true, demo: false, errors: {} };

/* ---------- terrain sampling ---------- */
function makeSampler(dem) {
  const { W, H, h } = dem;
  return (x, z) => {
    let [u, v] = xzFrac(x, z); u = Math.min(Math.max(u, 0), 1) * (W - 1); v = Math.min(Math.max(v, 0), 1) * (H - 1);
    const i = Math.min(W - 2, u | 0), j = Math.min(H - 2, v | 0), fu = u - i, fv = v - j;
    const e = h[j * W + i] * (1 - fu) * (1 - fv) + h[j * W + i + 1] * fu * (1 - fv) + h[(j + 1) * W + i] * (1 - fu) * fv + h[(j + 1) * W + i + 1] * fu * fv;
    return e;
  };
}
const Y = e => (e - BASE_E) * EX;            // elevation (m) -> scene height
const ground = (x, z) => Y(S.elev(x, z));
const elevFt = y => Math.round((y / EX + BASE_E) * 3.28084);

// snow detail for close-up ground: soft multi-scale noise, tiled in world space
const detailTex = (() => {
  const N = 256, cv = document.createElement('canvas'); cv.width = cv.height = N; const c = cv.getContext('2d'), d = c.createImageData(N, N);
  const g = new Float32Array(N * N); for (const [cell, w] of [[64, .45], [32, .3], [16, .17], [8, .08]]) {
    const R = N / cell, r = Array.from({ length: (R + 1) * (R + 1) }, () => rnd());
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const fx = x / cell, fy = y / cell, ix = fx | 0, iy = fy | 0, u = fx - ix, v = fy - iy, s = t => t * t * (3 - 2 * t);
      const at = (i, j) => r[((j % R) * (R + 1)) + (i % R)];
      g[y * N + x] += w * (at(ix, iy) * (1 - s(u)) * (1 - s(v)) + at(ix + 1, iy) * s(u) * (1 - s(v)) + at(ix, iy + 1) * (1 - s(u)) * s(v) + at(ix + 1, iy + 1) * s(u) * s(v));
    }
  }
  for (let i = 0; i < N * N; i++) { const v = Math.round(g[i] * 255); d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = v; d.data[i * 4 + 3] = 255; }
  c.putImageData(d, 0, 0); const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
})();
// terrain material: the painted map from afar; up close, forest floor turns to shaded snow and gets fine snow texture
const terrainUniforms = { uForest: { value: null }, uDetail: { value: detailTex } };
function terrainMaterial(tex, offset) {
  const mat = new THREE.MeshLambertMaterial({ map: tex, polygonOffset: !!offset, polygonOffsetFactor: offset ? 3 : 0, polygonOffsetUnits: offset ? 3 : 0 });
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, terrainUniforms);
    sh.vertexShader = 'varying vec3 vWPos;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = 'uniform sampler2D uForest; uniform sampler2D uDetail; varying vec3 vWPos;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      float fd = distance(vWPos, cameraPosition);
      float near = 1.0 - smoothstep(300.0, 1800.0, fd);
      float fm = texture2D(uForest, vMapUv).a;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.70, 0.76, 0.85), fm * near);
      float dn = texture2D(uDetail, vWPos.xz / 7.0).r * 0.55 + texture2D(uDetail, vWPos.xz / 37.0).r * 0.45;
      diffuseColor.rgb *= mix(1.0, 0.9 + 0.17 * dn, near);`);
  };
  return mat;
}
function buildTerrain(tex) {
  const seg = Math.min(S.dem.W, S.dem.hires ? (MOBILE ? 480 : 1024) : (MOBILE ? 320 : 520));
  const g = new THREE.PlaneGeometry(WORLD.w, WORLD.d, seg, Math.round(seg * WORLD.d / WORLD.w));
  g.rotateX(-Math.PI / 2); g.translate(WORLD.x0 + WORLD.w / 2, 0, WORLD.z0 + WORLD.d / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, ground(p.getX(i), p.getZ(i)));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, terrainMaterial(tex, true));
  m.receiveShadow = true; m.name = 'terrain';
  scene.add(m);
  const skirt = new THREE.Mesh(new THREE.BoxGeometry(WORLD.w, 400, WORLD.d), new THREE.MeshLambertMaterial({ color: '#b9c3cf' }));
  skirt.position.set(WORLD.x0 + WORLD.w / 2, -240, WORLD.z0 + WORLD.d / 2); scene.add(skirt);
}

/* ---------- winter surface + forest ---------- */
function buildSurface(imagery, osm) {
  const D = S.dem;
  let W, Hh, alpha;
  if (S.forestMask) { W = S.forestMask.W; Hh = S.forestMask.H; alpha = S.forestMask.a; }
  else {
    W = imagery ? imagery.width : 2048; Hh = imagery ? imagery.height : Math.round(2048 * WORLD.d / WORLD.w); alpha = new Uint8Array(W * Hh);
    const src = imagery ? imagery.getContext('2d').getImageData(0, 0, W, Hh).data : null;
    for (let j = 0; j < Hh; j++) for (let i = 0; i < W; i++) {
      const k = j * W + i, e = D.h[Math.min(D.H - 1, (j / Hh * D.H) | 0) * D.W + Math.min(D.W - 1, (i / W * D.W) | 0)];
      let forest;
      if (src) { const r = src[k * 4], gg = src[k * 4 + 1], b = src[k * 4 + 2], lum = .3 * r + .59 * gg + .11 * b; forest = lum < CONFIG.forestLum && gg >= r * .85 && b < gg * 1.25; }
      else { const x = WORLD.x0 + i / W * WORLD.w, z = WORLD.z0 + j / Hh * WORLD.d, n = Math.sin(x * .003) * Math.cos(z * .0027) + .5 * Math.sin(x * .0011 + z * .0017); forest = e < 3400 + n * 70; }
      alpha[k] = forest && e < 3480 ? 255 : 0;
    }
  }
  const mPerPx = WORLD.w / W;
  const mask = document.createElement('canvas'); mask.width = W; mask.height = Hh;
  const mc = mask.getContext('2d'), md = mc.createImageData(W, Hh);
  for (let k = 0; k < W * Hh; k++) md.data[k * 4 + 3] = alpha[k];
  mc.putImageData(md, 0, 0);
  const soft = document.createElement('canvas'); soft.width = W; soft.height = Hh;
  const sc = soft.getContext('2d', { willReadFrequently: true }); sc.filter = `blur(${Math.max(.6, 3 / mPerPx).toFixed(1)}px)`; sc.drawImage(mask, 0, 0);
  // cut ski runs and lift lines out of the forest
  const toPx = ([lat, lon]) => { const [u, v] = llFrac(lat, lon); return [u * W, v * Hh]; };
  sc.filter = 'none'; sc.globalCompositeOperation = 'destination-out'; sc.lineCap = sc.lineJoin = 'round';
  for (const p of osm.pistes) {
    sc.beginPath(); p.pts.forEach((q, n) => { const [x, y] = toPx(q); n ? sc.lineTo(x, y) : sc.moveTo(x, y); });
    if (p.area) { sc.closePath(); sc.fill(); } else { sc.lineWidth = 30 / mPerPx; sc.stroke(); }
  }
  for (const l of osm.lifts) { sc.beginPath(); l.pts.forEach((q, n) => { const [x, y] = toPx(q); n ? sc.lineTo(x, y) : sc.moveTo(x, y); }); sc.lineWidth = 14 / mPerPx; sc.stroke(); }
  sc.globalCompositeOperation = 'source-over';
  const mdata = sc.getImageData(0, 0, W, Hh).data;
  S.forestAt = (x, z) => { const [u, v] = xzFrac(x, z); if (u < 0 || v < 0 || u >= 1 || v >= 1) return 0; return mdata[(((v * Hh) | 0) * W + ((u * W) | 0)) * 4 + 3] / 255; };
  // slope: rock where snow can't stick, and soft shading in hollows
  const rock = new Float32Array(D.W * D.H), cell = WORLD.w / D.W;
  for (let j = 1; j < D.H - 1; j++) for (let i = 1; i < D.W - 1; i++) {
    const gx = (D.h[j * D.W + i + 1] - D.h[j * D.W + i - 1]) / (2 * cell), gz = (D.h[(j + 1) * D.W + i] - D.h[(j - 1) * D.W + i]) / (2 * cell);
    const deg = Math.atan(Math.hypot(gx, gz)) * 57.3; rock[j * D.W + i] = Math.max(0, Math.min(.8, (deg - 38) / 16));
  }
  const tex = document.createElement('canvas'); tex.width = W; tex.height = Hh;
  const tc = tex.getContext('2d'), td = tc.createImageData(W, Hh);
  for (let j = 0; j < Hh; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i, a = mdata[k * 4 + 3] / 255, n = hash(k) * .1 - .05;
    let r = 244, g = 247, b = 251;                                        // snow
    const rk = rock[Math.min(D.H - 1, (j / Hh * D.H) | 0) * D.W + Math.min(D.W - 1, (i / W * D.W) | 0)];
    if (rk > 0) { const n2 = hash(k * 7) * 26; r += (118 + n2 - r) * rk; g += (112 + n2 - g) * rk; b += (106 + n2 - b) * rk; }
    // from afar a forest reads as dark blue-green with snow between the crowns
    const fr = 62 + n * 90, fg = 82 + n * 100, fb = 84 + n * 90;
    td.data[k * 4] = r + (fr - r) * a; td.data[k * 4 + 1] = g + (fg - g) * a; td.data[k * 4 + 2] = b + (fb - b) * a; td.data[k * 4 + 3] = 255;
  }
  tc.putImageData(td, 0, 0);
  // faint run edging, like a trail map printed on the snow
  const COL = { novice: '#2e9e5b', easy: '#2e9e5b', intermediate: '#2c6be0', advanced: '#1b2433', expert: '#1b2433', freeride: '#d38b1d', extreme: '#d7262b' };
  tc.lineCap = tc.lineJoin = 'round';
  for (const p of osm.pistes) {
    if (p.area) continue;
    tc.beginPath(); p.pts.forEach((q, n) => { const [x, y] = toPx(q); n ? tc.lineTo(x, y) : tc.moveTo(x, y); });
    tc.globalAlpha = .13; tc.strokeStyle = COL[p.diff] || COL.intermediate; tc.lineWidth = Math.max(1, 2.5 / mPerPx); tc.stroke(); tc.globalAlpha = 1;
  }
  const t = new THREE.CanvasTexture(tex); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const ft = new THREE.CanvasTexture(soft); terrainUniforms.uForest.value = ft;
  return t;
}

/* ---------- trees: layered, snow-loaded spruce ---------- */
const spruceGeo = (() => {
  // four drooping tiers and a trunk; vertex colours carry the snow on each tier's upper face
  const pos = [], nor = [], col = [];
  const dark = [.045, .09, .07], mid = [.1, .16, .13], snow = [.8, .84, .9];
  const add = (geo, colorAt) => { const g = geo.toNonIndexed(), p = g.attributes.position, n = g.attributes.normal; for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(n.getX(i), n.getY(i), n.getZ(i)); col.push(...colorAt(p.getY(i), n.getY(i))); } };
  const trunk = new THREE.CylinderGeometry(.03, .045, .22, 5); trunk.translate(0, .11, 0); add(trunk, () => [.18, .12, .08]);
  const tiers = [[.1, .3, .25], [.27, .27, .21], [.43, .24, .17], [.58, .21, .13], [.72, .18, .09], [.84, .16, .05]];
  for (const [y0, h, r] of tiers) {
    const c = new THREE.ConeGeometry(r, h, 8, 2, false); c.translate(0, y0 + h / 2, 0);
    add(c, (y, ny) => { if (ny < -.5) return dark; const f = (y - y0) / h; const s = Math.max(0, Math.min(1, (f - .25) / .5)); return [mid[0] + (snow[0] - mid[0]) * s * .85, mid[1] + (snow[1] - mid[1]) * s * .85, mid[2] + (snow[2] - mid[2]) * s * .85].map((v, i) => f < .2 ? dark[i] : v); });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
})();
const treeMat = new THREE.MeshLambertMaterial({ vertexColors: true });
function placeTree(mesh, i, x, z, seed, m, q, s, v, c) {
  const h = 10 + hash(seed) * 14, w = .8 + hash(seed * 3) * .3;
  q.setFromAxisAngle(up0, hash(seed * 5) * 6.28); s.set(h * w, h, h * w); v.set(x, ground(x, z) - .5, z);
  m.compose(v, q, s); mesh.setMatrixAt(i, m);
  const k = .82 + hash(seed * 7) * .3; c.setRGB(k, k * (.97 + hash(seed * 11) * .06), k); mesh.setColorAt(i, c);
}
const up0 = new THREE.Vector3(0, 1, 0);
function buildTrees() {
  // the whole mountain, sparse enough for a phone
  const step = MOBILE ? 17 : 11, pos = [];
  for (let z = WORLD.z0; z < WORLD.z1; z += step) for (let x = WORLD.x0; x < WORLD.x1; x += step) {
    const sd = ((x * 73856093) ^ (z * 19349663)) | 0, jx = x + (hash(sd) - .5) * step, jz = z + (hash(sd + 1) - .5) * step;
    if (S.forestAt(jx, jz) > .5) pos.push([jx, jz, sd]);
  }
  const cap = MOBILE ? 60000 : 150000; while (pos.length > cap) pos.splice((rnd() * pos.length) | 0, 1);
  const mesh = new THREE.InstancedMesh(spruceGeo, treeMat, pos.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), v = new THREE.Vector3(), c = new THREE.Color();
  pos.forEach(([x, z, sd], i) => placeTree(mesh, i, x, z, sd, m, q, s, v, c));
  mesh.castShadow = !MOBILE; scene.add(mesh); S.trees = mesh;
  // a dense stand that follows the camera when it's close to the ground
  S.nearTrees = new THREE.InstancedMesh(spruceGeo, treeMat, MOBILE ? 12000 : 26000); S.nearTrees.count = 0; S.nearTrees.castShadow = !MOBILE; S.nearTrees.frustumCulled = false; scene.add(S.nearTrees);
}
function updateNearTrees(cx, cz, force) {
  const nt = S.nearTrees; if (!nt) return;
  if (!force && S.nearAt && Math.hypot(cx - S.nearAt[0], cz - S.nearAt[1]) < 150) return;
  S.nearAt = [cx, cz];
  const R = MOBILE ? 380 : 600, cap = nt.instanceMatrix.count, step = Math.max(4.2, Math.sqrt(Math.PI * R * R * .62 / cap)), m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), v = new THREE.Vector3(), c = new THREE.Color();
  let n = 0;
  const gx0 = Math.floor((cx - R) / step), gx1 = Math.ceil((cx + R) / step), gz0 = Math.floor((cz - R) / step), gz1 = Math.ceil((cz + R) / step);
  for (let gz = gz0; gz <= gz1 && n < nt.instanceMatrix.count; gz++) for (let gx = gx0; gx <= gx1 && n < nt.instanceMatrix.count; gx++) {
    const sd = (gx * 92821 + gz * 68917) | 0, x = gx * step + (hash(sd) - .5) * step * .9, z = gz * step + (hash(sd + 9) - .5) * step * .9;
    if ((x - cx) ** 2 + (z - cz) ** 2 > R * R) continue;
    const f = S.forestAt(x, z); if (f < .55 || hash(sd + 3) > .9) continue;
    placeTree(nt, n++, x, z, sd + 101, m, q, s, v, c);
  }
  nt.count = n; nt.instanceMatrix.needsUpdate = true; if (nt.instanceColor) nt.instanceColor.needsUpdate = true;
}

/* ---------- lifts ---------- */
const LTYPE = {
  gondola: { sp: 6, gap: 60, seats: 10, cabin: true, col: '#d7262b' }, mixed_lift: { sp: 6, gap: 50, seats: 8, cabin: true, col: '#d7262b' },
  cable_car: { sp: 8, gap: 400, seats: 60, cabin: true, col: '#d7262b' },
  chair_lift: { sp: 5, gap: 40, seats: 4 }, drag_lift: { sp: 3, gap: 14, seats: 1, surface: true }, 't-bar': { sp: 3, gap: 14, seats: 2, surface: true },
  platter: { sp: 3, gap: 14, seats: 1, surface: true }, rope_tow: { sp: 2.5, gap: 10, seats: 1, surface: true }, magic_carpet: { sp: 1.2, gap: 4, seats: 1, surface: true }
};
function buildLifts(osm) {
  const towerGeo = new THREE.CylinderGeometry(.9, 1.2, 1, 6); towerGeo.translate(0, .5, 0);
  const towerMat = new THREE.MeshLambertMaterial({ color: '#4a5260' });
  const cableMat = new THREE.LineBasicMaterial({ color: '#2a2f38', transparent: true, opacity: .85 });
  const stationMat = new THREE.MeshLambertMaterial({ color: '#7a4b31' }), roofMat = new THREE.MeshLambertMaterial({ color: '#f3f6fa' });
  const towers = [];
  for (const o of osm.lifts) {
    let pts = o.pts.map(([lat, lon]) => { const [x, z] = toXZ(lat, lon); return [x, z]; });
    if (ground(...pts[0]) > ground(...pts[pts.length - 1])) pts.reverse();
    // resample every 15 m
    const samp = [];
    for (let i = 1; i < pts.length; i++) { const [a, b] = [pts[i - 1], pts[i]], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L / 15)); for (let k = (i === 1 ? 0 : 1); k <= n; k++) samp.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]); }
    const info = matchLift(o.name), T = LTYPE[o.type] || LTYPE.chair_lift;
    const seats = (info && info.seats) || o.occ || T.seats;
    const surface = !!T.surface, clr = surface ? 1.5 : 11;
    const gy = samp.map(p => ground(p[0], p[1]));
    let cy = gy.map(v => v + clr);
    for (let pass = 0; pass < 6; pass++) cy = cy.map((v, i) => i === 0 || i === cy.length - 1 ? v : Math.max(gy[i] + clr * .6, (cy[i - 1] + v + cy[i + 1]) / 3));
    const P = samp.map((p, i) => new THREE.Vector3(p[0], cy[i], p[1]));
    const cum = [0]; for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + P[i].distanceTo(P[i - 1]));
    const len = cum[cum.length - 1]; if (len < 30) continue;
    const dir = new THREE.Vector3().subVectors(P[P.length - 1], P[0]).setY(0).normalize(), side = new THREE.Vector3(-dir.z, 0, dir.x);
    const off = surface ? 0 : (T.cabin ? 4 : 3);
    for (const sgn of surface ? [0] : [1, -1]) {
      const g = new THREE.BufferGeometry().setFromPoints(P.map(p => p.clone().addScaledVector(side, off * sgn).setY(p.y + 2)));
      scene.add(new THREE.Line(g, cableMat));
    }
    if (!surface) {
      const every = Math.max(1, Math.round(130 / 15));
      for (let i = every; i < P.length - every / 2; i += every) towers.push([P[i].x, gy[i], P[i].z, P[i].y + 2.5 - gy[i]]);
      for (const end of [P[0], P[P.length - 1]]) {
        const st = new THREE.Mesh(new THREE.BoxGeometry(16, 9, 12), stationMat); st.position.set(end.x, ground(end.x, end.z) + 4, end.z); st.lookAt(end.x + dir.x, st.position.y, end.z + dir.z); st.castShadow = true; scene.add(st);
        const rf = new THREE.Mesh(new THREE.BoxGeometry(18, 2, 14), roofMat); rf.position.copy(st.position).y += 5.5; rf.rotation.copy(st.rotation); scene.add(rf);
      }
    }
    const lift = {
      osm: o, name: o.name || info?.name || o.type.replace('_', ' '), info, type: o.type, T, seats, surface, P, cum, len, side, off,
      N: Math.max(2, Math.round(2 * len / T.gap)), dist: rnd() * 2 * len, spin: 0, prevUp: null, idx: S.lifts.length,
      top: P[P.length - 1], bottom: P[0], vert: P[P.length - 1].y - P[0].y
    };
    lift.g = 2 * len / lift.N; lift.prevUp = new Uint8Array(lift.N).fill(1);
    S.lifts.push(lift);
  }
  if (towers.length) {
    const tm = new THREE.InstancedMesh(towerGeo, towerMat, towers.length), m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();
    towers.forEach(([x, y, z, h], i) => { m.compose(v.set(x, y, z), q, s.set(1, h, 1)); tm.setMatrixAt(i, m); });
    tm.castShadow = true; scene.add(tm);
  }
  // moving carriers (chairs / cabins) and their riders
  const total = S.lifts.reduce((a, l) => a + (l.surface ? 0 : l.N), 0);
  const chairGeo = new THREE.BoxGeometry(1, 1, 1);
  S.chairMesh = new THREE.InstancedMesh(chairGeo, new THREE.MeshLambertMaterial({ color: '#ffffff' }), Math.max(1, total));
  S.riderMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: '#ffffff' }), Math.max(1, total));
  S.chairMesh.castShadow = S.riderMesh.castShadow = true;
  const c = new THREE.Color();
  let k = 0; for (const l of S.lifts) { if (l.surface) continue; l.k0 = k; for (let i = 0; i < l.N; i++, k++) { S.chairMesh.setColorAt(k, c.set(l.T.cabin ? l.T.col : '#2b313b')); S.riderMesh.setColorAt(k, c.set(PALETTE[(i * 7 + l.idx) % PALETTE.length])); } }
  S.chairMesh.frustumCulled = S.riderMesh.frustumCulled = false;
  scene.add(S.chairMesh, S.riderMesh);
}
const PALETTE = ['#d7262b', '#f2b33d', '#2c6be0', '#1b1b1b', '#e86fb0', '#16a3a3', '#ff7a1a', '#7b4dd6', '#ffffff'];
function liftPoint(l, s, out) {
  // s in [0, len]: position along centerline
  let lo = 0, hi = l.cum.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (l.cum[m] < s) lo = m; else hi = m; }
  const f = (s - l.cum[lo]) / ((l.cum[hi] - l.cum[lo]) || 1);
  return out.lerpVectors(l.P[lo], l.P[hi], f);
}

/* ---------- lift running state ---------- */
function liftOpen(l, T) {
  const hit = liveFor(l);
  if (hit) return /^(open|running|operating)/i.test(hit.status);
  if (!T.season || T.h < T.open || T.h >= T.close) return false;
  if (T.early && l.info && !['Winter Park', 'Getting around'].includes(l.info.ter)) return false;
  return true;
}
function liveFor(l) {
  if (!S.liveLifts) return null;
  if (l._live !== undefined && l._liveRef === S.liveLifts) return l._live;
  l._liveRef = S.liveLifts;
  return l._live = S.liveLifts.find(x => (l.info && matchLift(x.name) === l.info) || (x.name || '').toLowerCase() === (l.name || '').toLowerCase()) || null;
}
function crowd(T) { if (!T.season || T.h < T.open || T.h > T.close + .3) return 0; const b = .3 + .7 * Math.exp(-(((T.h - 11.6) / 2.3) ** 2)); return b * ((T.wd === 0 || T.wd === 6) ? 1 : .62) * (T.early ? .7 : 1); }
const occ = (l, i, lap, c) => c ? Math.min(l.seats, Math.floor(hash(l.idx * 977 + i * 7919 + lap * 104729) * (l.seats + 1) * c * 1.15)) : 0;

/* ---------- pistes + skiers ---------- */
function buildPistes(osm) {
  for (const p of osm.pistes) {
    if (p.area) continue;
    let P = p.pts.map(([lat, lon]) => { const [x, z] = toXZ(lat, lon); return new THREE.Vector3(x, 0, z); });
    const samp = []; for (let i = 1; i < P.length; i++) { const L = P[i].distanceTo(P[i - 1]), n = Math.max(1, Math.ceil(L / 12)); for (let k = (i === 1 ? 0 : 1); k <= n; k++) samp.push(new THREE.Vector3().lerpVectors(P[i - 1], P[i], k / n)); }
    samp.forEach(v => v.y = ground(v.x, v.z) + 1.2);
    if (samp.length < 4) continue;
    if (samp[0].y < samp[samp.length - 1].y) samp.reverse();
    const cum = [0]; for (let i = 1; i < samp.length; i++) cum.push(cum[i - 1] + samp[i].distanceTo(samp[i - 1]));
    if (cum[cum.length - 1] < 120) continue;
    S.pistes.push({ P: samp, cum, len: cum[cum.length - 1], diff: p.diff, name: p.name });
  }
  const n = MOBILE ? 600 : 1400;
  S.skierMesh = new THREE.InstancedMesh(new THREE.CapsuleGeometry(.5, 1, 2, 6), new THREE.MeshLambertMaterial({ color: '#fff' }), n);
  const c = new THREE.Color(); for (let i = 0; i < n; i++) S.skierMesh.setColorAt(i, c.set(PALETTE[i % PALETTE.length]));
  S.skierMesh.castShadow = true; S.skierMesh.frustumCulled = false; S.skierMesh.count = 0; scene.add(S.skierMesh);
  S.skierCap = n;
}
function pathAt(p, s, out) { let lo = 0, hi = p.cum.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (p.cum[m] < s) lo = m; else hi = m; } return out.lerpVectors(p.P[lo], p.P[hi], (s - p.cum[lo]) / ((p.cum[hi] - p.cum[lo]) || 1)); }

/* ---------- groomers ---------- */
function buildGroomers() {
  S.cats = [];
  const body = new THREE.BoxGeometry(5, 3, 8), mat = new THREE.MeshLambertMaterial({ color: '#d7262b', emissive: '#000' });
  const beam = new THREE.ConeGeometry(14, 60, 12, 1, true); beam.rotateX(-Math.PI / 2); beam.translate(0, 0, 34);
  const bmat = new THREE.MeshBasicMaterial({ color: '#ffe7a0', transparent: true, opacity: .18, depthWrite: false });
  for (let i = 0; i < 6 && S.pistes.length; i++) {
    const g = new THREE.Group(), b = new THREE.Mesh(body, mat); b.castShadow = true; g.add(b);
    const lb = new THREE.Mesh(beam, bmat); lb.position.y = 1; g.add(lb); g.userData.beam = lb;
    g.visible = false; scene.add(g);
    S.cats.push({ g, p: S.pistes[(rnd() * S.pistes.length) | 0], s: 0 });
  }
}

// send the groomers to runs the resort reports as groomed
function groomFromFeed() {
  if (!S.trails || !S.cats) return;
  const names = new Set(S.trails.filter(t => t.groomed).map(t => t.name.toLowerCase()));
  const groomed = S.pistes.filter(p => p.name && names.has(p.name.toLowerCase()));
  if (groomed.length) S.groomed = groomed;
}

/* ---------- buildings + POIs ---------- */
function buildBuildings(osm) {
  const wall = new THREE.MeshLambertMaterial({ color: '#8a5d40', emissive: '#000000' }), roof = new THREE.MeshLambertMaterial({ color: '#f3f6fa' });
  S.windowMat = wall;
  for (const b of osm.buildings.slice(0, 700)) {
    const P = b.pts.map(([lat, lon]) => toXZ(lat, lon)); if (P.length < 4) continue;
    const shape = new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z)));
    const h = (b.h || (b.levels ? b.levels * 3.4 : 7 + hash(P.length * 31 + (P[0][0] | 0)) * 8)) * 1.3;
    const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false }); g.rotateX(-Math.PI / 2);
    const gy = Math.min(...P.map(([x, z]) => ground(x, z)));
    const m = new THREE.Mesh(g, [roof, wall]); m.position.y = gy - 1; m.castShadow = m.receiveShadow = true; scene.add(m);
  }
}

/* ---------- rail + trains ---------- */
function buildRail(osm) {
  const ways = osm.rails.map(r => ({ ...r, used: false }));
  const chains = [];
  for (const w of ways) {
    if (w.used) continue; w.used = true;
    let seq = w.pts.map((p, i) => ({ p, t: w.tunnel })), a = w.nodes[0], b = w.nodes[w.nodes.length - 1];
    let grew = true;
    while (grew) {
      grew = false;
      for (const o of ways) {
        if (o.used || !o.nodes.length) continue;
        const s = o.nodes[0], e = o.nodes[o.nodes.length - 1], add = o.pts.map(p => ({ p, t: o.tunnel }));
        if (s === b) { seq = seq.concat(add.slice(1)); b = e; }
        else if (e === b) { seq = seq.concat(add.reverse().slice(1)); b = s; }
        else if (e === a) { seq = add.concat(seq.slice(1)); a = s; }
        else if (s === a) { seq = add.reverse().concat(seq.slice(1)); a = e; }
        else continue;
        o.used = true; grew = true;
      }
    }
    const P = seq.map(({ p }) => { const [x, z] = toXZ(p[0], p[1]); return new THREE.Vector3(x, 0, z); });
    const cum = [0]; for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + P[i].distanceTo(P[i - 1]));
    P.forEach((v, i) => v.y = ground(v.x, v.z) + 1.5);
    const tun = seq.map(x => x.t);
    // smooth heights outside tunnels so the train doesn't hop
    if (cum[cum.length - 1] > 400) chains.push({ P, cum, len: cum[cum.length - 1], tun });
  }
  S.chains = chains;
  const mat = new THREE.LineBasicMaterial({ color: '#5c5047' });
  for (const c of chains) {
    let run = [];
    const flush = () => { if (run.length > 1) scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(run), mat)); run = []; };
    c.P.forEach((p, i) => { if (c.tun[i]) flush(); else run.push(p.clone().setY(p.y + .3)); }); flush();
  }
}
function snapToRail(x, z) {
  let best = null;
  for (const c of S.chains) for (let i = 1; i < c.P.length; i++) {
    const a = c.P[i - 1], b = c.P[i], dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2)), d = Math.hypot(x - a.x - t * dx, z - a.z - t * dz);
    if (!best || d < best.d) best = { d, c, s: c.cum[i - 1] + t * (c.cum[i] - c.cum[i - 1]) };
  }
  return best;
}
function railAt(c, s, out) { s = Math.max(0, Math.min(c.len, s)); let lo = 0, hi = c.cum.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c.cum[m] < s) lo = m; else hi = m; } const f = (s - c.cum[lo]) / ((c.cum[hi] - c.cum[lo]) || 1); out.lerpVectors(c.P[lo], c.P[hi], f); return c.tun[lo] && c.tun[hi]; }
const carGeo = new THREE.BoxGeometry(3.2, 4.4, 25), carMat = new THREE.MeshLambertMaterial({ color: '#c6ccd4', emissive: '#000' }), locoMat = new THREE.MeshLambertMaterial({ color: '#3a4250' });
function trainName(t) { return /winter park/i.test(t.route) || +t.num > 1000 ? `Winter Park Express ${t.num}` : `${t.route || 'Amtrak'} ${t.num}`; }
function updateTrains(list) {
  const seen = new Set();
  for (const t of list) {
    seen.add(t.id);
    let tr = S.trains.get(t.id);
    if (!tr) { tr = { cars: [], label: null, s: null }; S.trains.set(t.id, tr); }
    tr.data = t;
    const [x, z] = toXZ(t.lat, t.lon), sn = Number.isFinite(x) ? snapToRail(x, z) : null;
    tr.onMap = !!(sn && sn.d < 700);
    if (tr.onMap) {
      if (tr.c !== sn.c || tr.s == null || Math.abs(tr.s - sn.s) > 4000) { tr.c = sn.c; tr.s = sn.s; tr.target = null; }
      if (tr.target != null && Math.abs(sn.s - tr.target) > 5) tr.dir = Math.sign(sn.s - tr.target);
      tr.target = sn.s;
    }
    if (!tr.cars.length) {
      const n = +t.num > 1000 ? 9 : 8;
      for (let i = 0; i < n; i++) { const m = new THREE.Mesh(carGeo, i ? carMat : locoMat); m.castShadow = true; m.visible = false; scene.add(m); tr.cars.push(m); }
      tr.label = addLabel(trainName(t), 'train', null, () => selectTrain(tr));
    }
  }
  for (const [id, tr] of S.trains) if (!seen.has(id)) { tr.cars.forEach(m => scene.remove(m)); tr.label.el.remove(); S.labels = S.labels.filter(l => l !== tr.label); S.trains.delete(id); }
}

/* ---------- labels ---------- */
function addLabel(text, cls, pos, onTap) {
  const el = document.createElement('button'); el.className = 'lbl ' + cls; el.textContent = text; el.type = 'button';
  if (onTap) el.addEventListener('click', e => { e.stopPropagation(); onTap(); }); else el.tabIndex = -1;
  $('labels').appendChild(el);
  const L = { el, pos: pos ? pos.clone() : new THREE.Vector3(), cls, visible: true }; S.labels.push(L); return L;
}
const vtmp = new THREE.Vector3();
function placeLabels() {
  const w = innerWidth, h = innerHeight, dist = camera.position.distanceTo(controls.target);
  for (const L of S.labels) {
    let show = S.labelsOn && L.visible;
    if (L.cls === 'food' && dist > 4200) show = false;
    if (L.cls === 'lift' && dist > 13000) show = false;
    if (L.lift) L.el.classList.toggle('off', L.lift.spin < .5);
    if (show) { vtmp.copy(L.pos).project(camera); if (vtmp.z > 1 || Math.abs(vtmp.x) > 1.1 || Math.abs(vtmp.y) > 1.1) show = false; }
    if (!show) { if (L.el.style.display !== 'none') L.el.style.display = 'none'; continue; }
    L.el.style.display = ''; L.el.style.transform = `translate(${((vtmp.x + 1) / 2 * w).toFixed(1)}px,${((1 - vtmp.y) / 2 * h).toFixed(1)}px) translate(-50%,-130%)`;
  }
}

/* ---------- selection card ---------- */
function openCard(html) { $('card').innerHTML = `<button class="x" id="cardx" aria-label="Close">×</button>${html}`; $('card').hidden = false; $('cardx').onclick = closeCard; }
function closeCard() { $('card').hidden = true; S.selected = null; S.hl.visible = false; }
function selectLift(l) {
  S.selected = l;
  S.hl.geometry.dispose(); S.hl.geometry = new THREE.BufferGeometry().setFromPoints(l.P.map(p => p.clone().setY(p.y + 3))); S.hl.visible = true;
  renderLiftCard();
}
function renderLiftCard() {
  const l = S.selected; if (!l || !l.P) return;
  const T = mountainNow(), on = l.spin > .5, i = l.info;
  const kind = i ? i.type : l.type.replace(/_/g, ' ');
  const riding = l.surface ? null : ridersUp(l, T), live = liveFor(l);
  const tr = live && S.trails ? S.trails.filter(t => (t.lifts || [t.lift]).includes(live.name)) : null;
  const runs = tr && tr.length ? { n: tr.length, open: tr.filter(t => t.status === 'open').length, g: tr.filter(t => t.groomed).length } : null;
  openCard(`<h2>${esc(l.name || 'Unnamed lift')}</h2><p class="sub">${esc(kind)}${i ? ` · ${i.seats} per ${l.T.cabin ? 'cabin' : 'chair'}` : ''}${i ? ` · ${esc(i.ter)}` : ''}</p>
  <dl>
   <dt>Status</dt><dd>${live ? esc(cap(live.status)) : on ? 'Spinning' : 'Stopped'} <span class="tag">${live ? 'live' : 'scheduled'}</span></dd>
   ${live && live.open ? `<dt>Hours today</dt><dd>${esc(live.open)} – ${esc(live.close)}</dd>` : ''}
   ${runs ? `<dt>Its runs</dt><dd>${runs.open} of ${runs.n} open${runs.g ? ` · ${runs.g} groomed` : ''}</dd>` : ''}
   ${i ? `<dt>Built</dt><dd>${i.year} · ${2026 - i.year} years old</dd>` : ''}
   <dt>Length</dt><dd>${Math.round(l.len * 3.28084).toLocaleString()} ft</dd>
   <dt>Bottom → top</dt><dd>${elevFt(l.bottom.y - 11).toLocaleString()} → ${elevFt(l.top.y - 11).toLocaleString()} ft</dd>
   ${riding != null ? `<dt>Riding up now</dt><dd>${riding}</dd>` : ''}
  </dl>${i && i.note ? `<p class="note">${esc(i.note)}</p>` : ''}`);
}
function ridersUp(l, T) { const c = crowd(T); let n = 0; if (l.spin < .5) return 0; for (let i = 0; i < l.N; i++) { const s = (l.dist + i * l.g) % (2 * l.len); if (s < l.len) n += occ(l, i, Math.floor((l.dist + i * l.g) / (2 * l.len)), c); } return n; }
function selectTrain(tr) {
  const t = tr.data; S.selected = tr; S.hl.visible = false;
  const next = (t.stations || []).find(s => !/departed/i.test(s.status || ''));
  const fraser = (t.stations || []).find(s => s.code === 'WIP' || s.code === 'WPR');
  const tm = v => v ? new Date(v).toLocaleTimeString('en-US', { timeZone: 'America/Denver', hour: 'numeric', minute: '2-digit' }) : '–';
  openCard(`<h2>${esc(trainName(t))}</h2><p class="sub">${esc(t.route)} · Amtrak <span class="tag">live</span></p>
  <dl><dt>Speed</dt><dd>${Math.round(t.speed)} mph</dd><dt>Status</dt><dd>${esc(t.state || '–')}</dd>
  ${next ? `<dt>Next stop</dt><dd>${esc(next.name)} · ${tm(next.arr || next.schArr)}</dd>` : ''}
  ${fraser ? `<dt>${esc(fraser.name)}</dt><dd>${esc(fraser.status || '')} ${tm(fraser.arr || fraser.schArr)}</dd>` : ''}
  <dt>On this map</dt><dd>${tr.onMap ? 'Yes' : 'Not yet'}</dd></dl>`);
}
const cap = s => (s || '').charAt(0).toUpperCase() + (s || '').slice(1);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* tap on the 3D scene: nearest lift line in screen space */
let down = null;
renderer.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', e => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
  let best = null, bd = MOBILE ? 26 : 16;
  for (const l of S.lifts) for (let i = 0; i < l.P.length; i += 2) {
    vtmp.copy(l.P[i]).project(camera); if (vtmp.z > 1) continue;
    const d = Math.hypot((vtmp.x + 1) / 2 * innerWidth - e.clientX, (1 - vtmp.y) / 2 * innerHeight - e.clientY);
    if (d < bd) { bd = d; best = l; }
  }
  if (best) selectLift(best); else if (!$('card').hidden) closeCard();
});

/* ---------- sky, sun, weather ---------- */
const skyDay = new THREE.Color('#cfe0f2'), skyNight = new THREE.Color('#0b1330'), skyDusk = new THREE.Color('#f0b483');
function updateSky(now) {
  const { el, az } = sunPosition(now);
  const d = 20000;
  sun.position.set(controls.target.x + Math.sin(az) * Math.cos(el) * d, Math.max(800, Math.sin(el) * d), controls.target.z - Math.cos(az) * Math.cos(el) * d);
  sun.target.position.copy(controls.target);
  const day = THREE.MathUtils.smoothstep(el, -0.1, 0.12), dusk = Math.max(0, 1 - Math.abs(el - 0.02) / 0.14);
  const cloud = S.weather ? (S.weather.cloud || 0) / 100 : .2;
  sun.intensity = 3.1 * day * (1 - cloud * .55);
  sun.color.set('#fff4e0').lerp(new THREE.Color('#ffb070'), dusk * .7);
  hemi.intensity = .25 + 1.05 * day; hemi.color.set(day > .5 ? '#c7dcff' : '#7f95c8');
  const bg = skyNight.clone().lerp(skyDay, day).lerp(skyDusk, dusk * .45);
  if (cloud > .6 && day > .5) bg.lerp(new THREE.Color('#d6dce3'), (cloud - .6) * 1.5);
  scene.background.copy(bg); scene.fog.color.copy(bg);
  const fogNear = S.weather && [45, 48].includes(S.weather.code) ? 1500 : isSnowCode(S.weather?.code) ? 4000 : 7000;

  const night = 1 - day;
  if (S.windowMat) S.windowMat.emissive.set('#ffb44a').multiplyScalar(night * .55);
  carMat.emissive.set('#ffd27a').multiplyScalar(night * .35);
  document.body.classList.toggle('night', night > .5);
  return night;
}
// snow particles around the camera target
const SNOW_N = MOBILE ? 1400 : 3500;
const snowGeo = new THREE.BufferGeometry(), snowPos = new Float32Array(SNOW_N * 3);
for (let i = 0; i < SNOW_N; i++) { snowPos[i * 3] = (Math.random() - .5) * 6000; snowPos[i * 3 + 1] = Math.random() * 2000; snowPos[i * 3 + 2] = (Math.random() - .5) * 6000; }
snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
const snow = new THREE.Points(snowGeo, new THREE.PointsMaterial({ color: '#ffffff', size: 2.2, sizeAttenuation: false, transparent: true, opacity: .85, depthWrite: false }));
snow.frustumCulled = false; scene.add(snow);

/* ---------- main loop ---------- */
const m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), s4 = new THREE.Vector3(), p4 = new THREE.Vector3(), p5 = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
let last = performance.now(), slow = 0, T = mountainNow(), night = 0;
function frame(now) {
  const dt = Math.min(.1, (now - last) / 1000); last = now; slow += dt;
  if (slow > 1) { slow = 0; T = mountainNow(); night = updateSky(new Date()); updateHud(); if (S.selected && S.selected.P) { const rn = document.querySelector('#card dd:last-of-type'); } }
  const c = crowd(T);
  // lifts
  if (S.chairMesh) {
    for (const l of S.lifts) {
      l.spin += ((liftOpen(l, T) ? 1 : 0) - l.spin) * Math.min(1, dt * .6);
      l.dist += l.T.sp * l.spin * dt;
      if (l.surface) continue;
      for (let i = 0; i < l.N; i++) {
        const raw = l.dist + i * l.g, s = raw % (2 * l.len), isUp = s < l.len, lap = Math.floor(raw / (2 * l.len));
        const along = isUp ? s : 2 * l.len - s;
        liftPoint(l, along, p4).addScaledVector(l.side, isUp ? l.off : -l.off);
        const k = l.k0 + i;
        if (l.T.cabin) { s4.set(3.2, 3.4, 3.2); p4.y -= 1.2; } else { s4.set(l.seats * .95, .7, 1.6); p4.y -= 2.2; }
        q4.setFromAxisAngle(up, Math.atan2(l.side.x, l.side.z));
        m4.compose(p4, q4, s4); S.chairMesh.setMatrixAt(k, m4);
        const o = isUp ? occ(l, i, lap, c) : 0;
        if (o && !l.T.cabin) { p5.copy(p4); p5.y += 1.2; s4.set(o * .9, 1.6, 1); m4.compose(p5, q4, s4); } else m4.makeScale(0, 0, 0);
        S.riderMesh.setMatrixAt(k, m4);
        // riders arriving at the top become skiers
        if (l.prevUp[i] && !isUp && S.pistes.length && S.skiers.length < S.skierCap) {
          const n = occ(l, i, lap, c);
          for (let j = 0; j < n; j++) spawnSkier(l.top, j);
        }
        l.prevUp[i] = isUp ? 1 : 0;
      }
    }
    S.chairMesh.instanceMatrix.needsUpdate = S.riderMesh.instanceMatrix.needsUpdate = true;
  }
  // skiers
  if (S.skierMesh) {
    let k = 0;
    S.skiers = S.skiers.filter(sk => sk.s < sk.p.len);
    for (const sk of S.skiers) {
      sk.s += sk.v * dt; if (sk.s < 0) continue;
      pathAt(sk.p, Math.min(sk.s, sk.p.len - .01), p4);
      pathAt(sk.p, Math.min(sk.s + 6, sk.p.len), p5);
      const dx = p5.x - p4.x, dz = p5.z - p4.z, m = Math.hypot(dx, dz) || 1, w = Math.sin(sk.s * .045 + sk.ph) * sk.w;
      p4.x += -dz / m * w; p4.z += dx / m * w; p4.y = ground(p4.x, p4.z) + 2.2;
      q4.identity(); if (S.flight) s4.set(.9, 1.7, .9); else s4.set(3.2, 3, 3.2); m4.compose(p4, q4, s4); S.skierMesh.setMatrixAt(k, m4); k++;
      if (k >= S.skierCap) break;
    }
    S.skierMesh.count = k; S.skierMesh.instanceMatrix.needsUpdate = true;
  }
  // groomers at night
  if (S.cats) {
    const groom = T.h >= 17.2 || T.h < 6.3;
    for (const cat of S.cats) {
      cat.g.visible = groom; if (!groom) continue;
      cat.s -= 3.5 * dt; if (cat.s <= 0) { const pool = S.groomed || S.pistes; cat.p = pool[(Math.random() * pool.length) | 0]; cat.s = cat.p.len; }
      pathAt(cat.p, cat.s, p4); pathAt(cat.p, Math.max(0, cat.s - 8), p5);
      cat.g.position.set(p4.x, ground(p4.x, p4.z) + 1.6, p4.z); cat.g.lookAt(p5.x, cat.g.position.y, p5.z);
      cat.g.userData.beam.visible = night > .3;
    }
  }
  // trains
  for (const tr of S.trains.values()) {
    if (!tr.onMap || !tr.c) { tr.cars.forEach(m => m.visible = false); tr.label.visible = false; continue; }
    const diff = tr.target - tr.s; tr.s += Math.sign(diff) * Math.min(Math.abs(diff), 32 * dt);
    const dirSign = tr.dir || 1;
    let anyVisible = false;
    tr.cars.forEach((m, i) => {
      const s = tr.s - dirSign * i * 26.5;
      const tunA = railAt(tr.c, s, p4); railAt(tr.c, s + 3, p5);
      m.visible = !tunA && s > 0 && s < tr.c.len; anyVisible ||= m.visible;
      m.position.copy(p4).setY(p4.y + 2.3); m.lookAt(p5.x, p4.y + 2.3, p5.z);
    });
    tr.label.visible = anyVisible; tr.label.pos.copy(tr.cars[0].position).setY(tr.cars[0].position.y + 8);
  }
  // snow
  const snowing = S.snowOn && (!S.weather || isSnowCode(S.weather.code) || (S.weather.snowfall || 0) > 0 || DEMO || S.demo);
  snow.visible = snowing;
  if (snowing) {
    const a = snowGeo.attributes.position.array, tx = controls.target.x, tz = controls.target.z, ty = ground(tx, tz);
    const wind = (S.weather?.wind || 8) * .45;
    for (let i = 0; i < SNOW_N; i++) {
      a[i * 3 + 1] -= dt * 90; a[i * 3] += dt * wind;
      if (a[i * 3 + 1] < -200) a[i * 3 + 1] += 2000;
      if (a[i * 3] > 3000) a[i * 3] -= 6000;
    }
    snow.position.set(tx, ty, tz); snowGeo.attributes.position.needsUpdate = true;
  }
  if (S.flight) flightStep(dt); else controls.update();
  { const cd = camera.position.distanceTo(controls.target), low = S.flight || cd < 2600;
    if (S.nearTrees) { S.nearTrees.visible = low; if (low) updateNearTrees(S.flight ? camera.position.x : controls.target.x, S.flight ? camera.position.z : controls.target.z); }
    // aerial perspective: distant ridges fade into blue haze, more so in poor weather
    const hz = S.weather && [45, 48].includes(S.weather.code) ? .35 : isSnowCode(S.weather?.code) ? .6 : 1;
    scene.fog.near = (S.flight ? 600 : cd * .7) * hz; scene.fog.far = (S.flight ? 9000 : cd * 3.2 + 6000) * hz; }
  renderer.render(scene, camera);
  placeLabels();
  requestAnimationFrame(frame);
}
function spawnSkier(top, j) {
  let best = null, bd = 260;
  for (const p of S.pistes) { const d = Math.hypot(p.P[0].x - top.x, p.P[0].z - top.z); if (d < bd && Math.random() < .7) { bd = d; best = p; } }
  if (!best) return;
  const v = { novice: 9, easy: 10, intermediate: 13, advanced: 15, expert: 16 }[best.diff] || 12;
  S.skiers.push({ p: best, s: -j * 10 - Math.random() * 20, v: v * (.75 + Math.random() * .6), ph: Math.random() * 6, w: 4 + Math.random() * 10 });
}
function warmSkiers() {
  const c = crowd(T); if (!c || !S.pistes.length) return;
  const n = Math.round(S.skierCap * .55 * c);
  for (let i = 0; i < n; i++) { const p = S.pistes[(Math.random() * S.pistes.length) | 0]; const v = 9 + Math.random() * 7; S.skiers.push({ p, s: Math.random() * p.len, v, ph: Math.random() * 6, w: 4 + Math.random() * 10 }); }
  for (const l of S.lifts) if (liftOpen(l, T)) l.spin = 1;
}

/* ---------- runs: list, highlight, fly-through ---------- */
const DIFF = { novice: ['Easier', '#2b9a57', 'circle', 0], easy: ['Easier', '#2b9a57', 'circle', 0], intermediate: ['More difficult', '#2c6be0', 'square', 1], advanced: ['Most difficult', '#111827', 'diamond', 2], expert: ['Experts only', '#111827', 'double', 3], freeride: ['Freeride', '#d38b1d', 'diamond', 4], extreme: ['Extreme', '#d7262b', 'double', 4] };
const diffOf = d => DIFF[d] || DIFF.intermediate;
const diffIcon = (d, size = 22) => {
  const [, col, shape] = diffOf(d), s = size, h = s / 2;
  const inner = shape === 'circle' ? `<circle cx="${h}" cy="${h}" r="${h * .62}" fill="${col}"/>` : shape === 'square' ? `<rect x="${s * .2}" y="${s * .2}" width="${s * .6}" height="${s * .6}" fill="${col}"/>`
    : shape === 'diamond' ? `<rect x="${s * .27}" y="${s * .27}" width="${s * .46}" height="${s * .46}" fill="${col}" transform="rotate(45 ${h} ${h})"/>` : `<rect x="${s * .08}" y="${s * .32}" width="${s * .34}" height="${s * .34}" fill="${col}" transform="rotate(45 ${s * .25} ${h})"/><rect x="${s * .58}" y="${s * .32}" width="${s * .34}" height="${s * .34}" fill="${col}" transform="rotate(45 ${s * .75} ${h})"/>`;
  return `<svg class="di" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}" aria-hidden="true">${inner}</svg>`;
};
function buildRuns() {
  // one entry per named run: its longest mapped stretch
  const by = new Map();
  for (const p of S.pistes) { if (!p.name) continue; const k = p.name.toLowerCase(); if (!by.has(k) || by.get(k).len < p.len) by.set(k, p); }
  S.runs = [...by.values()].map(p => ({ p, name: p.name, diff: p.diff, len: p.len, startFt: elevFt(p.P[0].y - 1.2), endFt: elevFt(p.P[p.P.length - 1].y - 1.2) }))
    .sort((a, b) => diffOf(a.diff)[3] - diffOf(b.diff)[3] || a.name.localeCompare(b.name));
  $('runsBtn').hidden = !S.runs.length;
}
// cinematic flyovers rendered offline (render/publish.py) and listed in /renders/index.json
let FILMS = {};
fetch('/renders/index.json', { cache: 'no-cache' }).then(r => r.ok && /json/.test(r.headers.get('content-type') || '') ? r.json() : {}).then(j => { FILMS = j || {}; if (!$('runs').hidden) renderRuns(); }).catch(() => {});
const filmFor = r => FILMS[r.name] || null;
async function playFilm(r) {
  const meta = await (await fetch(filmFor(r), { cache: 'no-cache' })).json();
  closeCard(); toggleRuns(false); toggleMenu(false);
  const v = $('filmVid'); v.src = meta.video; v.poster = meta.poster || ''; v.currentTime = 0;
  S.film = { meta, r }; $('film').hidden = false; document.body.classList.add('filming');
  $('flyName').textContent = r.name; $('flyHud').hidden = false;
  v.play().catch(() => { v.controls = true; });
  const tick = () => {
    if (!S.film) return;
    const tr = meta.track || [], t = v.currentTime; let k = 0; while (k < tr.length - 1 && tr[k + 1][0] <= t) k++;
    if (tr[k]) { $('flyAlt').textContent = tr[k][2].toLocaleString() + ' ft'; $('flyDist').textContent = miles(tr[k][1]); }
    $('flyBar').style.width = (v.duration ? v.currentTime / v.duration * 100 : 0).toFixed(1) + '%';
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  v.onended = () => endFilm();
}
function endFilm() {
  if (!S.film) return; const r = S.film.r; S.film = null;
  const v = $('filmVid'); v.pause(); v.removeAttribute('src'); v.load();
  $('film').hidden = true; $('flyHud').hidden = true; document.body.classList.remove('filming'); selectRun(r);
}
const liveRun = r => S.trails ? S.trails.find(t => (t.name || '').toLowerCase() === r.name.toLowerCase()) : null;
const miles = m => m * 3.28084 >= 5280 * .19 ? (m / 1609.34).toFixed(1) + ' mi' : Math.round(m * 3.28084).toLocaleString() + ' ft';
function renderRuns() {
  const q = ($('runSearch').value || '').toLowerCase();
  const list = S.runs.filter(r => !q || r.name.toLowerCase().includes(q));
  $('runsCount').textContent = S.runs.length;
  $('runsList').innerHTML = list.map(r => {
    const lv = liveRun(r), st = lv ? (lv.status === 'open' ? (lv.groomed ? 'Open · groomed' : 'Open') : esc(lv.status ? lv.status[0].toUpperCase() + lv.status.slice(1) : '')) : '';
    return `<button class="run${S.runSel === r ? ' on' : ''}" data-run="${esc(r.name)}">${diffIcon(r.diff)}<span><b>${esc(r.name)}${filmFor(r) ? ' <i class="filmtag">Flyover</i>' : ''}</b><small>${diffOf(r.diff)[0]} · starts at ${r.startFt.toLocaleString()} ft${st ? ' · ' + st : ''}</small></span></button>`;
  }).join('') || '<p class="fine">No runs match.</p>';
  $('runsList').querySelectorAll('[data-run]').forEach(b => b.onclick = () => { selectRun(S.runs.find(r => r.name === b.dataset.run)); if (MOBILE) toggleRuns(false); });
}
function toggleRuns(open) { $('runs').hidden = !open; $('runsBtn').setAttribute('aria-expanded', open); if (open) { toggleMenu(false); renderRuns(); } }
function runCurve(r, lift) {
  const pts = r.p.P.filter((_, i, a) => i % 3 === 0 || i === a.length - 1).map(v => new THREE.Vector3(v.x, ground(v.x, v.z) + lift, v.z));
  return new THREE.CatmullRomCurve3(pts, false, 'centripetal');
}
function selectRun(r) {
  if (!r) return;
  S.runSel = r; S.selected = null; S.hl.visible = false;
  if (S.runMesh) { scene.remove(S.runMesh); S.runMesh.geometry.dispose(); }
  const curve = runCurve(r, 3);
  S.runMesh = new THREE.Mesh(new THREE.TubeGeometry(curve, Math.min(600, Math.ceil(r.len / 8)), 6, 6, false), new THREE.MeshBasicMaterial({ color: '#d7262b' }));
  scene.add(S.runMesh);
  const mid = r.p.P[(r.p.P.length / 2) | 0]; flyTo(mid, Math.min(5200, Math.max(1600, r.len * 1.5)));
  const lv = liveRun(r), drop = r.startFt - r.endFt;
  openCard(`<h2>${diffIcon(r.diff, 20)} ${esc(r.name)}</h2><p class="sub">${diffOf(r.diff)[0]}${lv ? ` · ${esc(lv.status)}${lv.groomed ? ', groomed' : ''} <span class="tag">live</span>` : ''}</p>
   <dl><dt>Starts at</dt><dd>${r.startFt.toLocaleString()} ft</dd><dt>Vertical</dt><dd>${drop.toLocaleString()} ft</dd><dt>Length</dt><dd>${miles(r.len)}</dd></dl>
   ${filmFor(r) ? '<button class="cta" id="watchRun">Watch the flyover</button><button class="cta2" id="flyRun">Fly it live</button>' : '<button class="cta" id="flyRun">Fly this run</button>'}`);
  $('flyRun').onclick = () => startFlight(r);
  if ($('watchRun')) $('watchRun').onclick = () => playFilm(r);
  if (!$('runs').hidden) renderRuns();
}
function startFlight(r) {
  closeCard(); toggleRuns(false); toggleMenu(false);
  const curve = runCurve(r, 0), len = curve.getLength();
  S.flight = { r, curve, len, s: 0, phase: 'in', t: 0, from: camera.position.clone(), fromT: controls.target.clone(), labels: S.labelsOn };
  S.labelsOn = false; controls.enabled = false; camera.near = .5; camera.updateProjectionMatrix(); if (S.runMesh) S.runMesh.visible = false;
  document.body.classList.add('flying'); $('flyName').textContent = r.name; $('flyHud').hidden = false;
}
function endFlight() {
  const f = S.flight; if (!f) return; S.flight = null;
  S.labelsOn = f.labels; controls.enabled = true; camera.near = 20; camera.updateProjectionMatrix();
  document.body.classList.remove('flying'); $('flyHud').hidden = true; if (S.patch) S.patch.visible = false;
  const end = f.curve.getPointAt(1); controls.target.copy(end);
  camera.position.copy(end).add(new THREE.Vector3(600, 900, -900));
  selectRun(f.r);
}
// a fine terrain patch that follows the camera while flying, so close-up ground shows full detail
function updatePatch(cx, cz) {
  const SIZE = 1800, SEG = MOBILE ? 240 : 420;
  if (!S.patch) {
    const g = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG); g.rotateX(-Math.PI / 2);
    const t = scene.getObjectByName('terrain');
    S.patch = new THREE.Mesh(g, terrainMaterial(t.material.map, false)); S.patch.receiveShadow = true; S.patch.frustumCulled = false; scene.add(S.patch);
    S.patchAt = null;
  }
  if (S.patch.material.map !== scene.getObjectByName('terrain').material.map) S.patch.material.map = scene.getObjectByName('terrain').material.map;
  if (S.patchAt && Math.hypot(cx - S.patchAt[0], cz - S.patchAt[1]) < SIZE * .22) return;
  S.patchAt = [cx, cz];
  const g = S.patch.geometry, p = g.attributes.position, uv = g.attributes.uv, base = g.userData.base || (g.userData.base = p.array.slice());
  for (let i = 0; i < p.count; i++) {
    const x = base[i * 3] + cx, z = base[i * 3 + 2] + cz;
    p.setXYZ(i, x, ground(x, z), z); uv.setXY(i, (x - WORLD.x0) / WORLD.w, 1 - (z - WORLD.z0) / WORLD.d);
  }
  p.needsUpdate = uv.needsUpdate = true; g.computeVertexNormals(); g.computeBoundingSphere();
}
const fv = new THREE.Vector3(), fl = new THREE.Vector3(), fside = new THREE.Vector3();
function flightStep(dt) {
  const f = S.flight, start = f.curve.getPointAt(0), dir0 = f.curve.getTangentAt(0).setY(0).normalize();
  // the tee shot: sweep from wherever the camera is to high above and behind the top of the run
  const intro = start.clone().addScaledVector(dir0, -260).setY(start.y + 220);
  if (f.phase === 'in') {
    f.t += dt / 2.6; const e = f.t * f.t * (3 - 2 * f.t);
    camera.position.lerpVectors(f.from, intro, Math.min(1, e)); fl.lerpVectors(f.fromT, start, Math.min(1, e)); camera.lookAt(fl);
    if (f.t >= 1) { f.phase = 'run'; f.t = 0; }
    return;
  }
  // the run: ease in, cruise, ease out, dropping from the tee view to skier height over the first stretch
  const cruise = 46, v = cruise * Math.min(1, .25 + f.s / 120) * Math.min(1, .35 + (f.len - f.s) / 160);
  f.s = Math.min(f.len, f.s + v * dt);
  const u = f.s / f.len, pos = f.curve.getPointAt(u, fv), tan = f.curve.getTangentAt(u);
  fside.set(-tan.z, 0, tan.x).normalize();
  const carve = Math.sin(f.s / 55) * 7 * Math.min(1, f.s / 200);
  const x = pos.x + fside.x * carve, z = pos.z + fside.z * carve;
  const drop = Math.exp(-f.s / 75), h = 8 + 210 * drop;
  const gy = Math.max(ground(x, z), ground(x + tan.x * 15, z + tan.z * 15));
  const back = 260 * drop;
  if (S.snowOn && snow.visible) snow.position.set(x, gy, z);
  camera.position.set(x - tan.x * back, gy + h, z - tan.z * back);
  updatePatch(x, z); S.patch.visible = true;
  const ahead = f.curve.getPointAt(Math.min(1, u + 70 / f.len), fl); ahead.y = ground(ahead.x, ahead.z) + 2;
  camera.lookAt(ahead.lerp(pos, drop * .6));
  $('flyAlt').textContent = Math.round((ground(x, z) / EX + BASE_E) * 3.28084).toLocaleString() + ' ft';
  $('flyDist').textContent = miles(f.s);
  $('flyBar').style.width = (u * 100).toFixed(1) + '%';
  if (f.s >= f.len) { f.phase = 'done'; f.t += dt; }
  if (f.phase === 'done' && f.t > .8) endFlight();
}
$('runsBtn').onclick = () => toggleRuns($('runs').hidden);
$('runsClose').onclick = () => toggleRuns(false);
$('runSearch').oninput = renderRuns;
$('flyExit').onclick = () => S.film ? endFilm() : endFlight();

/* ---------- HUD + menu ---------- */
function updateHud() {
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const open = S.lifts.filter(l => l.spin > .5).length;
  const w = S.weather, deg = v => v == null ? '–' : Math.round(v) + '°';
  $('hud').innerHTML = `<div class="now">Now · ${esc(w ? (WX[w.code] || '') : 'Loading')}</div>
   ${w ? `<div class="tr"><b>${deg(w.baseTemp)}</b><span>Base<br>9,000 ft</span></div><div class="tr"><b>${deg(w.temp)}</b><span>Summit<br>12,060 ft</span></div>` : ''}
   <div class="sub">${DAYS[T.wd]} ${fmtH(T.h)} · ${open}/${S.lifts.length} lifts</div>`;
  if (!$('menu').hidden) renderMenu();
}
function renderMenu() {
  const w = S.weather, trains = [...S.trains.values()];
  const lifts = [...S.lifts].sort((a, b) => (b.spin > .5) - (a.spin > .5) || a.name.localeCompare(b.name));
  $('menuBody').innerHTML = `
  <section><h3>Conditions <span class="tag">${w ? 'live' : S.errors.weather ? 'unavailable' : 'loading'}</span></h3>
   ${w ? `<dl><dt>Summit-ish</dt><dd>${Math.round(w.temp)}°F, feels ${Math.round(w.feels)}°F</dd><dt>Sky</dt><dd>${esc(WX[w.code] || '–')}</dd><dt>Wind</dt><dd>${Math.round(w.wind)} mph, gusts ${Math.round(w.gust)}</dd><dt>Snow, last 24h</dt><dd>${w.snow24 != null ? w.snow24.toFixed(1) + '"' : '–'}</dd>${w.depthIn != null ? `<dt>Modeled depth</dt><dd>${Math.round(w.depthIn)}"</dd>` : ''}</dl>` : (S.errors.weather ? '<p>Could not reach Open-Meteo.</p>' : '<p>Loading weather…</p>')}</section>
  <section><h3>Trains <span class="tag">${S.errors.trains ? 'unavailable' : 'live'}</span></h3>
   ${trains.length ? trains.map(tr => `<button class="row" data-train="${esc(tr.data.id)}"><b>${esc(trainName(tr.data))}</b><span>${tr.onMap ? 'On the map now' : esc(nextStopText(tr.data))}</span></button>`).join('') : `<p>${S.errors.trains ? 'Could not reach the Amtrak feed.' : 'No California Zephyr or Winter Park Express running near here right now.'}</p>`}
   <p class="fine">The Winter Park Express runs Thu–Sun, Dec 10 – Apr 4. The California Zephyr passes through the Moffat Tunnel daily.</p></section>
  ${S.trails ? `<section><h3>Runs <span class="tag">live</span></h3><dl><dt>Open</dt><dd>${S.trails.filter(t => t.status === 'open').length} of ${S.trails.length}</dd><dt>Groomed</dt><dd>${S.trails.filter(t => t.groomed).length}</dd></dl></section>` : ''}
  <section><h3>Lifts <span class="tag">${S.liveLifts ? 'live' : 'scheduled'}</span></h3>
   ${lifts.map(l => `<button class="row" data-lift="${l.idx}"><b><i class="dot ${l.spin > .5 ? 'on' : ''}"></i>${esc(l.name || 'Unnamed lift')}</b><span>${liveFor(l) ? esc(cap(liveFor(l).status)) : l.spin > .5 ? 'Spinning' : 'Stopped'}</span></button>`).join('')}
   ${S.liveLifts ? '' : `<p class="fine">The live lift feed isn't reachable right now, so status follows the posted hours (weekdays 9–4, weekends 8–4 from Dec 5).</p>`}</section>
  <section><h3>More tiny places</h3><a class="row" href="/den/"><b>Tiny DEN</b><span>Denver International, live</span></a></section>
  <section><h3>About</h3><p class="fine">${S.demo ? '<b>Demo terrain:</b> the elevation or map services could not be reached, so this is a stand-in mountain. ' : ''}Terrain: AWS Terrain Tiles (USGS 3DEP). Imagery used only to find the forest: USGS National Map. Lifts, runs, rail and buildings © OpenStreetMap contributors. Lift and run status: Winter Park's mountain-report feed. Trains: Amtraker (Amtrak Track Your Train). Weather: Open-Meteo. Chairs, riders, skiers and groomers are simulated. Not to scale vertically (×${EX}).</p></section>`;
  $('menuBody').querySelectorAll('[data-lift]').forEach(b => b.onclick = () => { const l = S.lifts[+b.dataset.lift]; flyTo(l.P[(l.P.length / 2) | 0], 2600); selectLift(l); toggleMenu(false); });
  $('menuBody').querySelectorAll('[data-train]').forEach(b => b.onclick = () => { const tr = [...S.trains.values()].find(t => t.data.id === b.dataset.train); if (tr) { if (tr.onMap) flyTo(tr.cars[0].position, 2200); selectTrain(tr); toggleMenu(false); } });
}
function nextStopText(t) { const n = (t.stations || []).find(s => !/departed/i.test(s.status || '')); if (!n) return t.state || ''; const v = n.arr || n.schArr; return `Next: ${n.name}${v ? ' · ' + new Date(v).toLocaleTimeString('en-US', { timeZone: 'America/Denver', hour: 'numeric', minute: '2-digit' }) : ''}`; }
function toggleMenu(open) { $('menu').hidden = !open; $('menuBtn').setAttribute('aria-expanded', open); if (open) renderMenu(); }
$('menuBtn').onclick = () => toggleMenu($('menu').hidden);
$('menuClose').onclick = () => toggleMenu(false);
$('snowBtn').onclick = () => { S.snowOn = !S.snowOn; $('snowBtn').setAttribute('aria-pressed', S.snowOn); };
$('lblBtn').onclick = () => { S.labelsOn = !S.labelsOn; $('lblBtn').setAttribute('aria-pressed', S.labelsOn); };
$('homeBtn').onclick = () => home(true);

let fly = null;
function flyTo(p, dist) { const dir = camera.position.clone().sub(controls.target).normalize(); fly = { t0: performance.now(), a: controls.target.clone(), b: p.clone(), ca: camera.position.clone(), cb: p.clone().addScaledVector(dir, dist) }; }
(function flyLoop() { if (fly) { const f = Math.min(1, (performance.now() - fly.t0) / 1400), e = f * f * (3 - 2 * f); controls.target.lerpVectors(fly.a, fly.b, e); camera.position.lerpVectors(fly.ca, fly.cb, e); if (f >= 1) fly = null; } requestAnimationFrame(flyLoop); })();
function home(animate) {
  const [x, z] = toXZ(39.874, -105.772), y = ground(x, z) * .6;
  const tgt = new THREE.Vector3(x, y, z), pos = tgt.clone().add(new THREE.Vector3(1400, MOBILE ? 6200 : 4300, -(MOBILE ? 6800 : 5600)));
  if (animate) { fly = { t0: performance.now(), a: controls.target.clone(), b: tgt, ca: camera.position.clone(), cb: pos }; }
  else { controls.target.copy(tgt); camera.position.copy(pos); }
}

/* ---------- demo map data (used only if OpenStreetMap is unreachable) ---------- */
function demoOSM() {
  const L = (a, b) => [toLL(...a), toLL(...b)];
  const f = (u, v) => [WORLD.x0 + u * WORLD.w, WORLD.z0 + (1 - v) * WORLD.d];
  const lifts = [
    ['The Gondola', 'gondola', [.47, .82], [.40, .46]], ['Panoramic Express', 'chair_lift', [.42, .45], [.38, .37]], ['Super Gauge Express', 'chair_lift', [.30, .8], [.25, .47]],
    ['Wild Spur Express', 'chair_lift', [.66, .82], [.57, .56]], ['Olympia Express', 'chair_lift', [.48, .68], [.41, .48]], ['Iron Horse', 'chair_lift', [.20, .8], [.16, .58]], ['Arrow', 'chair_lift', [.50, .83], [.50, .74]]
  ].map(([name, type, a, b], i) => ({ id: i, name, type, pts: L(f(...a), f(...b)), tags: {} }));
  const pistes = [];
  for (const l of lifts) for (let k = 0; k < 3; k++) {
    const [la, lo] = l.pts[1], [lb, lob] = l.pts[0], pts = [];
    for (let t = 0; t <= 1.0001; t += .1) pts.push([la + (lb - la) * t + Math.sin(t * 3.1) * .0025 * (k - 1), lo + (lob - lo) * t + Math.sin(t * 3.1 + k) * .004 * (k - 1)]);
    pistes.push({ id: pistes.length, name: ['Cranmer', 'Lower Hughes', 'Outhouse', 'Village Way', 'Bradley\'s Plunge', 'Derailer', 'Allen Phipps', 'Mulligan\'s Mile', 'Hughes', 'Stagecoach', 'Jabberwocky', 'Riflesight Notch', 'Cheshire Cat', 'Lonesome Whistle', 'Parsenn\'s Park', 'Bellmar', 'Butler', 'Cranmer Cutoff', 'Gandy Dancer', 'Sleeper', 'Topper'][pistes.length % 21], diff: ['easy', 'intermediate', 'advanced'][k], area: false, pts });
  }
  const rails = [{ id: 1, nodes: [1, 2], tunnel: false, pts: [toLL(...f(.95, .9)), toLL(...f(.55, .88))] }, { id: 2, nodes: [2, 3], tunnel: false, pts: [toLL(...f(.55, .88)), toLL(...f(.40, .87))] }, { id: 3, nodes: [3, 4], tunnel: true, pts: [toLL(...f(.40, .87)), toLL(...f(.0, .9))] }];
  const buildings = []; for (let i = 0; i < 40; i++) { const [cx, cz] = f(.44 + rnd() * .12, .84 + rnd() * .05), s = 14 + rnd() * 20; buildings.push({ pts: [[cx - s, cz - s], [cx + s, cz - s], [cx + s, cz + s], [cx - s, cz + s], [cx - s, cz - s]].map(p => toLL(...p)), levels: 2 + (rnd() * 3 | 0) }); }
  return { lifts, pistes, rails, buildings, pois: [{ kind: 'food', name: 'Sunspot', lat: lifts[0].pts[1][0], lon: lifts[0].pts[1][1] }] };
}

/* ---------- boot ---------- */
const withTimeout = (p, ms, fallback) => Promise.race([p, new Promise(r => setTimeout(() => r(fallback), ms))]);
const note = (msg) => { const n = $('demo'); if (msg) { n.textContent = msg; n.hidden = false; } else n.hidden = true; };
async function boot() {
  status('Raising the mountain…');
  const demP = (DEMO ? Promise.reject(new Error('demo')) : loadDEM()).catch(e => { console.warn(e); return null; });
  const imgP = (DEMO ? Promise.resolve(null) : loadImagery(MOBILE ? 2048 : 4096)).catch(() => null);
  const osmP = (DEMO ? Promise.reject(new Error('demo')) : loadOSM()).then(parseOSM).catch(e => { console.warn('OSM failed', e); S.errors.osm = e.message; return null; });
  let dem = await withTimeout(demP, 30000, null); if (!dem) { dem = fakeDEM(); S.demo = true; }
  S.dem = dem; S.elev = makeSampler(dem);
  status('Painting the snow…');
  if (dem.hires) { try { S.forestMask = await loadForest(); } catch (e) { console.info('no baked forest map yet'); } }
  S.imagery = dem.real && !S.forestMask ? await withTimeout(imgP, 25000, null) : null;
  await new Promise(r => setTimeout(r, 20));
  // show the mountain right away; lifts and runs are added when the map data arrives
  buildTerrain(buildSurface(S.imagery, { lifts: [], pistes: [], rails: [], buildings: [], pois: [] }));
  S.hl = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#d7262b', linewidth: 2 })); S.hl.visible = false; scene.add(S.hl);
  home(false); T = mountainNow(); night = updateSky(new Date()); updateHud();
  $('loading').hidden = true;
  requestAnimationFrame(frame);
  // live feeds
  const pollTrains = () => loadTrains().then(l => { S.errors.trains = null; updateTrains(l); }).catch(e => { S.errors.trains = e.message; });
  const pollWeather = () => loadWeather().then(w => { S.weather = w; S.errors.weather = null; }).catch(e => { S.errors.weather = e.message; });
  const pollLifts = () => loadLiftStatus().then(d => { S.liveLifts = d.lifts; S.trails = d.trails; S.liftSource = d.source; groomFromFeed(); if (S.selected && S.selected.P && !$('card').hidden) renderLiftCard(); if (!$('runs').hidden) renderRuns(); }).catch(() => { S.liveLifts = null; });
  pollTrains(); pollWeather(); pollLifts();
  setInterval(pollTrains, 60e3); setInterval(pollWeather, 10 * 60e3); setInterval(pollLifts, 2 * 60e3);
  // map layer
  note(S.demo ? 'Demo terrain · live map services unreachable' : 'Loading lifts and runs…');
  let osm = await osmP;
  if (!osm || !osm.lifts.length) {
    if (S.demo) osm = demoOSM();
    else { buildTrees(); note('Couldn\'t load the lift map right now. Reload to try again.'); return; }
  }
  addMapLayer(osm);
  note(S.demo ? 'Demo terrain · live map services unreachable' : null);
  pollTrains();
}
function addMapLayer(osm) {
  const t = scene.getObjectByName('terrain'), tex = buildSurface(S.imagery, osm);
  t.material.map.dispose(); t.material.map = tex; t.material.needsUpdate = true; if (S.patch) { S.patch.material.map = tex; S.patch.material.needsUpdate = true; }
  buildTrees(); buildLifts(osm); buildPistes(osm); buildGroomers(); buildBuildings(osm); buildRail(osm);
  for (const l of S.lifts) if (l.name && !l.surface) addLabel(l.name, 'lift', l.top.clone().setY(l.top.y + 18), () => selectLift(l)).lift = l;
  for (const p of osm.pois) { const [x, z] = toXZ(p.lat, p.lon); const y = ground(x, z); addLabel(p.kind === 'peak' ? `${p.name}${p.ele ? ' · ' + Math.round(p.ele * 3.28084).toLocaleString() + ' ft' : ''}` : p.name, p.kind === 'peak' ? 'peak' : 'food', new THREE.Vector3(x, y + 14, z)); }
  buildRuns();
  T = mountainNow(); warmSkiers(); groomFromFeed(); updateHud();
}
window.__twp = { S, camera, controls, flyTo, selectLift, toggleMenu, selectRun, startFlight, playFilm };
boot().catch(e => { console.error(e); status('Something went wrong loading the mountain. ' + e.message); });
