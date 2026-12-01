// Current mountain weather from Open-Meteo, cached at the edge.
import { getJSON, send } from './_util.js';
const URL_ = 'https://api.open-meteo.com/v1/forecast?latitude=39.886,39.861&longitude=-105.763,-105.777&elevation=2743,3676' +
  '&current=temperature_2m,apparent_temperature,snowfall,weather_code,cloud_cover,wind_speed_10m,wind_gusts_10m,is_day' +
  '&hourly=snow_depth&daily=snowfall_sum,sunrise,sunset&past_days=1&forecast_days=2' +
  '&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=America%2FDenver';
export default async function handler(req, res) {
  try { send(res, 200, await getJSON(URL_), 600); } catch (e) { send(res, 502, { error: e.message }, 60); }
}
