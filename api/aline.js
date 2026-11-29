// Live A Line trains (Union Station <-> Denver Airport) from RTD's GTFS-realtime vehicle positions.
import { send } from './_util.js';
import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
const URL_ = 'https://www.rtd-denver.com/files/gtfs-rt/VehiclePosition.pb';
export default async function handler(req, res) {
  try {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 10000);
    const r = await fetch(URL_, { signal: ctl.signal, headers: { 'User-Agent': 'tiny-den (hobby map)' } }).finally(() => clearTimeout(t));
    if (!r.ok) throw new Error('rtd ' + r.status);
    const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(new Uint8Array(await r.arrayBuffer()));
    const all = feed.entity.filter(e => e.vehicle && e.vehicle.position).map(e => {
      const v = e.vehicle;
      return { id: (v.vehicle && (v.vehicle.label || v.vehicle.id)) || e.id, route: v.trip && v.trip.routeId || '', dir: v.trip ? v.trip.directionId : null,
        lat: v.position.latitude, lon: v.position.longitude, bearing: v.position.bearing ?? null, speed: v.position.speed ?? null,
        ts: v.timestamp ? Number(v.timestamp) * 1000 : null, stop: v.stopId || null, status: v.currentStatus ?? null };
    });
    const isA = v => /^(A|113A|A-?Line|AL)$/i.test(v.route);
    let trains = all.filter(isA);
    // if the route id ever changes, fall back to rail-speed vehicles along the A Line corridor (Pena Blvd / I-70)
    if (!trains.length) trains = all.filter(v => v.lat > 39.76 && v.lat < 39.87 && v.lon > -104.99 && v.lon < -104.66 && (v.speed ?? 0) > 18);
    send(res, 200, { now: Date.now(), trains, routes: [...new Set(all.map(v => v.route))].slice(0, 200) }, 15);
  } catch (e) { send(res, 502, { error: e.message }, 15); }
}
