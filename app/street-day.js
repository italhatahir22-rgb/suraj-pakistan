/* One summer day on one street, for any year from 2026 to 2036. Feeds the 3D street and the guided tour.
   Uses the same forecast, bill model and planners as the "Tomorrow on your street" page. */
const MIX0 = { small: 15, medium: 25, large: 10, shops: 4, mosques: 1, schools: 0, pumps: 0, chargers: 1 };
/* the hottest clear June day on record for the place in 2025, shifted by any extra heat */
const hotDays = new Map();
function hotDay(n, extra = 0) {
  const c = E_.loadCity(CITY[n]); if (!hotDays.has(n)) { let best = 160, bv = -1e9; for (let d = 152; d < 181; d++) { let t = 0, g = 0; for (let h = 0; h < 24; h++) { t = Math.max(t, c.T[d * 24 + h]); g += c.G[d * 24 + h]; } const v = t + g / 1000; if (v > bv) { bv = v; best = d; } } hotDays.set(n, best); }
  const d = hotDays.get(n), s = (d - 2) * 24, g = (a, k = 0) => Array.from({ length: 96 }, (_, i) => a[s + i] + k); const dt = new Date(Date.UTC(2025, 0, d));
  return { live: false, temp: g(c.T, extra), ghi: g(c.G), cloud: g(c.C), rh: g(c.R), doy0: d - 1, month: dt.getUTCMonth(), dow: 3, date: `${dt.getUTCDate()} ${MONL[dt.getUTCMonth()]}`, hot: true };
}
function streetDay(q) {
  const c = CITY[q.city || 'Lahore'], m = q.mix || MIX0, y = (q.year || 2026) - 2026, homes = m.small + m.medium + m.large, evs = E_.logistic(.01, q.evEnd ?? .4, y, 10) * homes * 1.6;
  const P = { ...m, homes: Object.entries(HOMES).map(([k, v]) => ({ n: +m[k] || 0, winter: v[1], summer: v[2] })), grow: Math.pow(1 + (q.growth ?? .02), y), share: Math.round(E_.logistic(.18, q.solEnd ?? .5, y, 10) * 100), kw: q.kw ?? 6, batt: q.batt ?? 10, gridc: true, kva: q.kva || 100, coord: true, cutsH: q.cut ? HRS.map((_, h) => (h === 14 || h === 20 ? 1 : 0)) : new Array(24).fill(0),
    on: { pump: 1, wash: 1, iron: 1, geyser: 0, bike: 1, car: 1 }, bikes: evs * .83, cars: evs * .17 };
  const w = q.weather || hotDay(q.city || 'Lahore', q.heat || 0), d = dayPlan(P, c, w); return { ...sceneOf(d, !!q.manager, P.share, evs), year: 2026 + y, hotter: (q.heat || 0) > 0 };
}
/* a planned day, as the street needs to see it: with the load manager on, or with an ordinary inverter and nobody planning */
function sceneOf(d, on, share, evs) {
  const z = new Array(24).fill(0), b = on ? (d.pb ? d.pb.b : z) : d.plain.b, soc = on ? (d.pb ? d.pb.soc : z) : d.plain.soc, g = on ? d.grid : d.plain.grid, isEv = a => a.id === 'bike' || a.id === 'car' || a.id === 'chargers';
  const evOf = L => HRS.map((_, h) => L.reduce((s, a) => s + (isEv(a) && (h - a.start + 24) % 24 < a.hrs ? a.kw : 0), 0)), ev = evOf(on ? d.pa.list : d.pa.list.map(a => ({ ...a, start: a.usual })));
  return { d, on, load: on ? d.pa.load : d.usual, grid: g, other: on ? d.plain.grid : d.grid, pv: d.pv, batt: b, soc, cap: d.bat * .9, limit: d.limit, cost: on ? d.c3 : d.cPlain, costOther: on ? d.cPlain : d.c3, cost0: d.c0, price: d.price, temp: d.tmp, evs, homes: d.homes, share, ev, peak: Math.max(...g), peakH: g.indexOf(Math.max(...g)), over: g.filter(v => v > d.limit).length, w: d.w, cut: d.cut };
}
