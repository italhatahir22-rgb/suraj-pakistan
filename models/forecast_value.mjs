/* What a forecast is worth: plan the street battery the night before, then charge it for what really happened.
   Demand: 30 metered Lahore homes, April and May 2019 (unseen). Sun: Lahore on the same dates in 2025, forecast by the sunlight model.
   Run: node forecast_value.mjs */
import fs from 'node:fs'; import { createRequire } from 'node:module';
const E = createRequire(import.meta.url)('../app/engine.js'), J = n => JSON.parse(fs.readFileSync(new URL('../data/' + n + '.json', import.meta.url)));
const D = J('demand_model'), S = J('solar_model'), c = J('cities').cities.Lahore, A = { ...E.DEFAULTS }; E.loadCity(c); c.name = 'Lahore';
const R = D.replay, homes = 12, kw = 6, bat = homes * 10, tax = (1 + A.duty / 100) * (1 + A.gst / 100), H = [...Array(24).keys()], SOC = { inverter: bat * .18, yesterday: bat * .18, bill: bat * .18, meter: bat * .18, perfect: bat * .18 }, tot = { idle: 0, inverter: 0, yesterday: 0, bill: 0, meter: 0, perfect: 0, nosolar: 0 }, rows = [];
const DOY = s => Math.round((Date.parse(s + 'T00:00Z') - Date.UTC(2019, 0, 1)) / 864e5);                 // 0 = 1 January
R.days.forEach((day, i) => { if (i === 0) return; const d = DOY(day), m = +day.slice(5, 7) - 1, price = H.map(h => ((E.isPeak(m, h) ? E.TOU_HOME.peak : E.TOU_HOME.off) + A.adj) * tax);
  const s = (d - 1) * 24, g = a => Array.from({ length: 72 }, (_, k) => a[(s + k) % 8760]), wx = { temp: g(c.T), ghi: g(c.G), cloud: g(c.C), rh: g(c.R) }, f = E.forecastSun(S, c, wx, d);
  const pv = E.ghiToPv(c, f.ghi, wx.temp.slice(24), f.sun, d + 1, c.tilt, 180, 5), act = E.ghiToPv(c, wx.ghi.slice(24), wx.temp.slice(24), f.sun, d + 1, c.tilt, 180, 5), prev = E.ghiToPv(c, wx.ghi.slice(0, 24).concat(wx.ghi.slice(24, 48)), wx.temp.slice(0, 48), f.sun, d, c.tilt, 180, 5);
  const day24 = a => H.map(h => (a[h + 1] ?? 0) * homes * kw), P = day24(pv), Q = day24(act), Y = day24(prev), L = R.actual[i], off = price[0], ef = Math.sqrt(.92), cap = bat * .9;
  /* follow the planned charge and discharge as closely as the real day allows; charge that was meant to come from sun only uses real spare sun */
  const live = (k, b) => { let soc = SOC[k], c = 0; for (let h = 0; h < 24; h++) { let x = b[h]; if (x > 0) x = Math.min(x, (cap - soc) / ef); else x = -Math.min(-x, soc * ef, Math.max(0, L[h] - Q[h])); const spare = Math.max(0, Q[h] - L[h] - Math.max(0, x)); if (spare > 0 && x >= 0) x += Math.min(spare, bat * .5 - x, (cap - soc) / ef - x); soc += x >= 0 ? x * ef : x / ef; const n = L[h] - Q[h] + x; c += n >= 0 ? n * price[h] : n * A.buyback; } SOC[k] = soc; return c; };
  const plan = (k, load, sun) => live(k, E.planBattery(load, sun, price, A.buyback, bat, bat * .5, SOC[k], true, 0, off * .97).b);
  const pl = E.plainInverter(L, Q, bat, bat * .5, SOC.inverter); SOC.inverter = pl.soc[23];
  const r = { idle: E.dayCost(L, Q, price, A.buyback), inverter: pl.grid.reduce((t, g, h) => t + (g >= 0 ? g * price[h] : g * A.buyback), 0), yesterday: plan('yesterday', R.actual[i - 1], Y), bill: plan('bill', R.bill[i], P), meter: plan('meter', R.pred[i], P), perfect: plan('perfect', L, Q), nosolar: E.dayCost(L, H.map(() => 0), price, A.buyback) };
  for (const k in tot) tot[k] += r[k]; rows.push({ day, ...Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Math.round(v)])) }); });
for (const k in SOC) tot[k] -= SOC[k] * Math.sqrt(.92) * 48;                      // charge left at the end is worth an off-peak unit
const n = rows.length, share = k => (tot.idle - tot[k]) / (tot.idle - tot.perfect); const out = { days: n, homes: R.homes, panelsKw: homes * kw, batteryKwh: bat, perDay: Object.fromEntries(Object.entries(tot).map(([k, v]) => [k, Math.round(v / n)])), captured: { inverter: +share('inverter').toFixed(4), yesterday: +share('yesterday').toFixed(4), bill: +share('bill').toFixed(4), meter: +share('meter').toFixed(4) }, rows };
fs.writeFileSync(new URL('../data/forecast_value.json', import.meta.url), JSON.stringify(out)); console.log(out.days, out.perDay, out.captured);
