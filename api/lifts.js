// Live lift + trail status from Winter Park's own mountain-report feed (Alterra / MtnPowder, resort id 5).
import { getJSON, send } from './_util.js';
const FEEDS = ['https://mtnpowder.com/feed/5/lifts', 'https://snowreporting.herokuapp.com/feed/5/lifts'];
export default async function handler(req, res) {
  let raw = null, source = null, errors = [];
  for (const u of FEEDS) { try { raw = await getJSON(u); source = new URL(u).host; break; } catch (e) { errors.push(e.message); } }
  if (!Array.isArray(raw)) return send(res, 502, { error: 'lift feed unavailable', details: errors }, 30);
  const day = new Date().toLocaleDateString('en-US', { timeZone: 'America/Denver', weekday: 'long' });
  const trails = [];
  const lifts = raw.map(l => {
    for (const t of l.Trails || []) trails.push({ name: t.Name, lift: l.Name, area: t.MountainAreaName, status: (t.StatusEnglish || t.Status || '').toLowerCase(), difficulty: t.Difficulty, groomed: /yes/i.test(t.Grooming || ''), glades: /yes/i.test(t.Glades || '') });
    const h = l.Hours && l.Hours[day];
    return { name: l.Name, status: (l.StatusEnglish || l.Status || '').toLowerCase(), type: l.LiftType || null, area: l.MountainAreaName || null, open: h ? h.Open : null, close: h ? h.Close : null, updated: l.UpdateDate || null };
  });
  // each lift lists every run it serves, so the same run appears under several lifts
  const seen = new Map();
  for (const t of trails) { const k = t.name.toLowerCase(); if (!seen.has(k)) seen.set(k, { ...t, lifts: [t.lift] }); else seen.get(k).lifts.push(t.lift); }
  send(res, 200, { source, fetched: new Date().toISOString(), lifts, trails: [...seen.values()] }, 60);
}
