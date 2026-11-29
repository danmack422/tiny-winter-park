// Live Amtrak positions for the trains that pass Winter Park (California Zephyr 5/6, Winter Park Express) via Amtraker.
import { getJSON, send } from './_util.js';
const NUMS = ['5', '6', '1105', '1106', '1107', '1108'];
export default async function handler(req, res) {
  try {
    const d = await getJSON('https://api-v3.amtraker.com/v3/trains');
    const out = {};
    for (const [num, list] of Object.entries(d || {})) {
      const keep = (list || []).filter(t => NUMS.includes(String(num)) || /winter park/i.test(t.routeName || ''));
      if (keep.length) out[num] = keep;
    }
    send(res, 200, out, 30);
  } catch (e) { send(res, 502, { error: e.message }, 15); }
}
