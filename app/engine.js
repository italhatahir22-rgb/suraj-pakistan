/* Calculation engine: sun geometry, PV output, bills, batteries, finance, simulation.
   No page code in here, so it can be tested from Node (see tests/). */
(function (root) {
'use strict';
const rad = Math.PI / 180, DAYS = [31,28,31,30,31,30,31,31,30,31,30,31];
const MONTH_OF_DAY = []; DAYS.forEach((n, m) => { for (let i = 0; i < n; i++) MONTH_OF_DAY.push(m); });
const unpack = s => { const b = atob(s), a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; };
const sum = a => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/* ---------- prices and rules (editable on the "Models and data" page) ---------- */
const DEFAULTS = {
  buyback: 8.13, buybackOld: 25.32, adj: 5.53, gst: 18, duty: 1.5,
  panel: 42, batteryKwh: 50000, hybridPerKw: 12000, bessKwh: 48000,
  tariffGrowth: 6, discount: 14, degradation: 0.5, omPct: 1, soiling: 5, batteryYears: 12, inverterYears: 12,
  diesel: 120, gridCO2: 0.40, panelW: 585, panelM2: 2.58
};
/* A-1 residential, S.R.O. 279(I)/2026. Unprotected homes pay the rate of the slab they end up in on every unit. */
const SLABS = [[100,22.44,275],[200,28.91,300],[300,33.10,350],[400,36.46,400],[500,38.95,500],[600,40.22,675],[700,41.85,675],[Infinity,47.20,675]];
const TOU_HOME = { peak: 46.85, off: 34.53, fixed: 675 };
const INDUSTRY = {
  B1: { name: 'B-1 small industry (up to 25 kW)', peak: 35.74, off: 25.48, fixedCons: 1000, fixedKw: 0 },
  B2: { name: 'B-2 industry (25 to 500 kW)', peak: 35.68, off: 22.83, fixedCons: 0, fixedKw: 1250 },
  B3: { name: 'B-3 industry (up to 5 MW, 11 kV)', peak: 35.68, off: 23.67, fixedCons: 0, fixedKw: 1250 },
  B4: { name: 'B-4 industry (66 kV and above)', peak: 35.68, off: 23.38, fixedCons: 0, fixedKw: 1250 },
  A2: { name: 'A-2 commercial (shops, offices)', peak: 43.82, off: 35.15, fixedCons: 0, fixedKw: 1250 },
  D2: { name: 'D-2 farm tube-well', peak: 29.54, off: 28.69, fixedCons: 0, fixedKw: 400 }
};
/* peak window start hour by month (4 hours long): Dec-Feb 5pm, Mar-May 6pm, Jun-Aug 7pm, Sep-Nov 6pm */
const PEAK_START = [17,17,18,18,18,19,19,19,18,18,18,17];
const isPeak = (m, h) => h >= PEAK_START[m] && h < PEAK_START[m] + 4;

/* ---------- sun and panels ---------- */
/* hour h covers the clock hour h..h+1; weather files store the average of the hour that ends at the stamp */
function sunAt(lat, lon, doy, hr) {
  const B = 2 * Math.PI * (doy - 81) / 364, eot = 9.87 * Math.sin(2 * B) - 7.53 * Math.cos(B) - 1.5 * Math.sin(B);
  const ha = 15 * (hr + (4 * (lon - 75) + eot) / 60 - 12) * rad, dec = 23.45 * Math.sin(2 * Math.PI * (284 + doy) / 365) * rad, la = lat * rad;
  return { cz: Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha), ha, dec };
}
const clearsky = (cz, elev) => { if (cz <= 0) return 0; const c = Math.max(cz, 1e-3); return 1098 * c * Math.exp(-0.057 / c) * (1 + 0.00004 * (elev || 0)); };
function cosAOI(lat, s, tilt, az) {
  const la = lat * rad, b = tilt * rad, g = (az - 180) * rad, sd = Math.sin(s.dec), cd = Math.cos(s.dec), sl = Math.sin(la), cl = Math.cos(la), sb = Math.sin(b), cb = Math.cos(b), ch = Math.cos(s.ha);
  return sd*sl*cb - sd*cl*sb*Math.cos(g) + cd*cl*cb*ch + cd*sl*sb*Math.cos(g)*ch + cd*sb*Math.sin(g)*Math.sin(s.ha);
}
function pvHour(lat, s, ghi, dni, temp, tilt, az, soiling) {
  const beamH = Math.min(dni * Math.max(s.cz, 0), ghi), dhi = ghi - beamH, cb = Math.cos(tilt * rad);
  const poa = (s.cz > 0.02 ? dni * Math.max(cosAOI(lat, s, tilt, az), 0) : 0) + dhi * (1 + cb) / 2 + ghi * 0.2 * (1 - cb) / 2;
  const tc = temp + poa * 25 / 800;
  return clamp(poa / 1000 * (1 - 0.0030 * (tc - 25)) * (1 - soiling / 100) * 0.96 * 0.955 * 0.97, 0, 1);
}
function loadCity(c) {
  if (c.G) return c;
  const g = unpack(c.g), d = unpack(c.d), t = unpack(c.t); c.G = Float32Array.from(g, x => x * 5); c.D = Float32Array.from(d, x => x * 5); c.T = Float32Array.from(t, x => x / 3 - 30);
  c.C = unpack(c.c); c.R = unpack(c.r); c.H = Float32Array.from(unpack(c.heat), x => x / 3 - 30);
  return c;
}
/* 8,760 hourly outputs of 1 kW of panels, scaled from 2025 to the 25-year average */
function pvYear(c, tilt, az, soiling) {
  loadCity(c); const out = new Float32Array(8760);
  for (let i = 0; i < 8760; i++) { if (c.G[i] <= 0) continue; const s = sunAt(c.lat, c.lon, 1 + Math.floor((i - .5) / 24), ((i - .5) % 24 + 24) % 24); out[(i + 8759) % 8760] = Math.min(1, pvHour(c.lat, s, c.G[i], c.D[i], c.T[i], tilt, az, soiling) * c.clim); }
  return out;                               // out[i] = clock hour i..i+1
}
const monthly = (a) => { const m = new Array(12).fill(0); for (let i = 0; i < 8760; i++) m[MONTH_OF_DAY[(i / 24) | 0]] += a[i]; return m; };

/* ---------- demand ---------- */
const AC_USE = [.95,.92,.88,.82,.75,.62,.45,.35,.32,.35,.42,.52,.62,.70,.74,.70,.62,.58,.60,.68,.78,.88,.95,1.0];
/* damp air makes ACs work harder, so humidity counts as well as heat */
const coolNeed = (t, rh) => t > 25 ? Math.max(0, t - 25 + .08 * (rh - 40)) : 0;
/* winter bill sets the base load (shape learned from the UCI data); the summer extra follows this city's heat */
function homeLoad(c, winterUnits, summerUnits, shape, acUse) {
  loadCity(c); const out = new Float32Array(8760), cool = new Float32Array(8760), use = acUse || AC_USE; let jja = 0;
  for (let i = 0; i < 8760; i++) { const h = i % 24, d = (i / 24) | 0, dow = (d + 2) % 7, m = MONTH_OF_DAY[d];      // 1 Jan 2025 was a Wednesday
    out[i] = winterUnits / 30.4 * shape[dow >= 5 ? 1 : 0][h]; cool[i] = coolNeed(c.T[i], c.R[i]) * use[h]; if (m >= 5 && m <= 7) jja += cool[i]; }
  const k = jja > 0 ? Math.max(0, summerUnits - winterUnits) * 3 / jja : 0;
  for (let i = 0; i < 8760; i++) out[i] += k * cool[i];
  return out;
}
/* every month's units entered: build the year from them, then scale each month to match */
function homeLoadMonths(c, units, shape, acUse) {
  const win = Math.min(...units), sum3 = (units[5] + units[6] + units[7]) / 3, out = homeLoad(c, win, Math.max(win, sum3), shape, acUse), m = monthly(out);
  for (let i = 0; i < 8760; i++) { const k = MONTH_OF_DAY[(i / 24) | 0]; out[i] *= m[k] > 0 ? units[k] / m[k] : 0; } return out;
}
/* a district or any point: hourly weather from the nearest measured city, shifted month by month to the local sunlight and heat of its map square */
function makePlace(base, tile, baseTile, info) {
  loadCity(base); const r = tile[4].map((v, m) => baseTile[4][m] > 0 ? v / baseTile[4][m] : 1), dT = tile[6].map((v, m) => v - baseTile[6][m]), G = new Float32Array(8760), D = new Float32Array(8760), T = new Float32Array(8760);
  for (let i = 0; i < 8760; i++) { const m = MONTH_OF_DAY[(i / 24) | 0]; G[i] = Math.min(1100, base.G[i] * r[m]); D[i] = Math.min(1050, base.D[i] * r[m]); T[i] = base.T[i] + dT[m]; }
  const dA = (tile[7] - baseTile[7]) || 0, H = Float32Array.from(base.H, x => x + dA), lat = info.lat;
  const p = { ...base, ...info, G, D, T, C: base.C, R: base.R, H, tilt: Math.round(clamp(base.tilt + (lat - base.lat) * .9, 10, 40)), hot_thr: base.hot_thr + dA, tmax_rec: tile[5], base: base.name };
  p.yield25 = Math.round(base.yield25 * sum(pvYear(p, p.tilt, 180, 5)) / Math.max(1, sum(pvYear(base, base.tilt, 180, 5)))); return p;
}
/* any point on Earth from a year of Open-Meteo weather (hours in Pakistan time, so the sun maths matches) */
function placeFromWeather(w, info) {
  const n = 8760, f = (a, d) => Float32Array.from({ length: n }, (_, i) => a[i] == null ? d : a[i]);
  const p = { ...info, G: f(w.shortwave_radiation, 0), D: f(w.direct_normal_irradiance, 0), T: f(w.temperature_2m, 20), C: Uint8Array.from(f(w.cloud_cover, 0)), R: Uint8Array.from(f(w.relative_humidity_2m, 50)), clim: 1, p90: .96, elev: info.elev || 0, hot_thr: 99, tmax_rec: Math.max(...f(w.temperature_2m, 0)) };
  p.H = new Float32Array(365 * 25); let best = 0, bt = 20; for (let t = 10; t <= 40; t += 2) { const y = sum(pvYear(p, t, info.lat < 0 ? 0 : 180, 5)); if (y > best) { best = y; bt = t; } } p.tilt = bt; p.yield25 = Math.round(best); return p;
}
/* ---------- solar tube-wells ---------- */
/* approximate crop water need in central Punjab, mm per month, Jan to Dec (FAO-56 style, before rain) */
const CROPS = {
  wheat: { name: 'Wheat (Nov to Apr)', mm: [55, 80, 120, 90, 0, 0, 0, 0, 0, 0, 30, 45] },
  rice: { name: 'Rice (Jun to Oct)', mm: [0, 0, 0, 0, 0, 250, 300, 280, 230, 90, 0, 0] },
  cotton: { name: 'Cotton (May to Oct)', mm: [0, 0, 0, 0, 80, 160, 200, 190, 140, 60, 0, 0] },
  cane: { name: 'Sugarcane (all year)', mm: [40, 55, 100, 150, 200, 220, 200, 180, 150, 110, 60, 40] },
  maize: { name: 'Maize (Jul to Oct)', mm: [0, 0, 0, 0, 0, 0, 120, 150, 130, 60, 0, 0] },
  orchard: { name: 'Orchard, citrus or mango', mm: [50, 60, 90, 120, 150, 160, 140, 130, 120, 90, 60, 50] },
  fodder: { name: 'Fodder, berseem (Nov to Apr)', mm: [60, 90, 130, 110, 0, 0, 0, 0, 0, 0, 50, 50] }
};
/* pumping energy: water lifted through the total head, at a wire-to-water efficiency */
function tubewell(q) {
  const { acres, crop, share, depthFt, eff, pv1 } = q, m3 = CROPS[crop].mm.map(v => v / 1000 * acres * 4047 * share / .7),           // 70% of pumped water reaches the roots
    head = depthFt * .3048 * 1.15 + 6, kwh = m3.map(v => v * 1000 * 9.81 * head / 3.6e6 / (eff || .45)), pvM = monthly(pv1).map((v, i) => v / DAYS[i]);
  const need = kwh.map((v, i) => v / DAYS[i]), kw = Math.max(...need.map((v, i) => v / Math.max(pvM[i], .1))), hrs = need.map((v, i) => v > 0 ? v / Math.max(kw, .1) : 0);
  const peakFlow = Math.max(...m3.map((v, i) => v / DAYS[i])) / 7;                      // m3 per hour over about 7 good sun hours
  return { m3, head, kwh, need, kw: Math.ceil(kw * 2) / 2, hrs, pumpKw: Math.ceil(peakFlow * 1000 * 9.81 * head / 3.6e6 / (eff || .45) * 2) / 2, total: sum(kwh), water: sum(m3) };
}
/* cooling units per degree for the same home, used for a single forecast day */
function coolFactor(c, winterUnits, summerUnits, acUse) { loadCity(c); const use = acUse || AC_USE; let j = 0; for (let i = 151 * 24; i < 243 * 24; i++) j += coolNeed(c.T[i], c.R[i]) * use[i % 24]; return j > 0 ? Math.max(0, summerUnits - winterUnits) * 3 / j : 0; }
/* tomorrow's hourly use for a home that knows one winter and one summer bill (units a month). Linear by hour, trained on 31 Lahore homes; see models/train_demand_v3.py */
function billDay(M, winter, summer, temp, rh, temp0, rh0, weekend) {
  const w = winter / 730, e = Math.max(0, summer - winter) / 730, CN = M.cool_norm, C = M.coef, cl = temp.map((t, h) => coolNeed(t, rh[h])), dc = sum(cl) / CN / 24, yc = sum(temp0.map((t, h) => coolNeed(t, rh0[h]))) / CN / 24, cold = Math.max(0, 16 - sum(temp) / 24) / 6, we = weekend ? 1 : 0;
  return cl.map((c, h) => Math.max(.02 * w, w * (C[0][h] + we * C[1][h] + cold * C[2][h]) + e * (C[3][h] * c / CN + C[4][h] * dc + C[5][h] * yc + C[6][h] * dc * we)));
}
const SHIFTS = {
  day: { name: 'One shift, 8am to 5pm', f: h => h >= 8 && h < 17 ? 1 : .12 },
  two: { name: 'Two shifts, 6am to 10pm', f: h => h >= 6 && h < 22 ? 1 : .15 },
  full: { name: 'Round the clock', f: () => 1 },
  shop: { name: 'Shop or office, 10am to 9pm', f: h => h >= 10 && h < 21 ? 1 : .10 },
  cold: { name: 'Cold storage', f: h => .8 + .25 * Math.sin((h - 8) / 24 * 2 * Math.PI) },
  pump: { name: 'Tube-well, 8am to 4pm', f: h => h >= 8 && h < 16 ? 1 : .02 },
  school: { name: 'School, 7:30am to 2pm', f: h => h >= 7 && h < 14 ? 1 : h >= 14 && h < 16 ? .35 : .06 },
  hospital: { name: 'Hospital, busiest by day', f: h => .62 + .38 * (h >= 8 && h < 20 ? 1 : 0) },
  mosque: { name: 'Mosque, five prayers', f: h => [5, 13, 16, 18, 20].includes(h) ? 1 : [6, 14, 19, 21].includes(h) ? .5 : .08 },
  office: { name: 'Office, 9am to 5pm', f: h => h >= 9 && h < 17 ? 1 : h >= 8 && h < 19 ? .4 : .08 },
  tower: { name: 'Telecom tower, steady', f: () => 1 },
  society: { name: 'Housing society, homes and street lights', f: h => [.62,.55,.52,.5,.5,.55,.68,.7,.62,.58,.58,.6,.65,.7,.72,.72,.75,.85,1,1,.98,.9,.8,.7][h] }
};
function bizLoad(c, unitsMonth, shift, sundayOff, seasonal) {
  loadCity(c); const out = new Float32Array(8760), f = SHIFTS[shift].f; let s = 0;
  for (let i = 0; i < 8760; i++) { const h = i % 24, d = (i / 24) | 0, dow = (d + 2) % 7; let v = f(h); if (sundayOff && dow === 6) v = .12; v *= 1 + (seasonal || 0) * Math.max(0, c.T[i] - 22) / 18; out[i] = v; s += v; }
  const k = unitsMonth * 12 / s; for (let i = 0; i < 8760; i++) out[i] *= k; return out;
}

/* ---------- a year with panels and a battery ---------- */
/* Panels feed the load first, then the battery, then the grid. The battery keeps its charge for the evening. */
function simulate(load, pv1, kw, batt, opt) {
  const P = opt || {}, cap = batt * .9, rate = batt * .5, eff = Math.sqrt(.92), inv = P.invKw || Infinity;
  const r = { impPeak: new Float64Array(12), impOff: new Float64Array(12), exp: new Float64Array(12), load: 0, pv: 0, self: 0, batt: 0, spill: 0, maxDay: new Float64Array(12), max: new Float64Array(12), out: 0, outServed: 0, outDiesel: 0 };
  let soc = cap * .5; const hours = P.hourly ? { grid: new Float32Array(8760), pv: new Float32Array(8760), b: new Float32Array(8760), soc: new Float32Array(8760) } : null;
  for (let i = 0; i < 8760; i++) {
    const m = MONTH_OF_DAY[(i / 24) | 0], h = i % 24, L = load[i], pk = isPeak(m, h), cut = P.cuts && P.cuts[h], g = cut && batt <= 0 && !P.sync ? 0 : Math.min(pv1[i] * kw, inv);   // plain grid-tied inverters switch off in an outage
    let net = L - g, b = 0;
    if (net < 0) { b = -Math.min(-net, rate, (cap - soc) / eff); soc += -b * eff; }
    else if (batt > 0 && (cut || pk || !P.tou || h >= PEAK_START[m] || h < 6)) { b = Math.min(net, rate, soc * eff); soc -= b / eff; }
    net -= b; r.load += L; r.pv += g; if (b > 0) r.batt += b;
    if (cut) { r.out += L; if (net > 0) { r.outDiesel += net; r.outServed += L - net; } else { r.outServed += L; r.spill += -net; } net = 0; }
    if (net > 0) { if (pk) r.impPeak[m] += net; else r.impOff[m] += net; if (net > r.max[m]) r.max[m] = net; }
    else if (P.noExport) r.spill += -net; else r.exp[m] += -net;
    if (hours) { hours.grid[i] = net; hours.pv[i] = g; hours.b[i] = b; hours.soc[i] = soc; }
  }
  r.imp = sum(r.impPeak) + sum(r.impOff); r.expT = sum(r.exp); r.self = r.pv - r.expT - r.spill; r.hours = hours; return r;
}
/* ---------- bills ---------- */
function homeBill(units, peakUnits, sanctioned, A, tou, prot) {
  let e, f;
  if (prot && units <= 260) { e = Math.min(units, 100) * 10.54 + Math.max(0, units - 100) * 13.01; f = (units <= 100 ? 200 : 300) * sanctioned; }
  else if (tou) { e = peakUnits * TOU_HOME.peak + (units - peakUnits) * TOU_HOME.off; f = TOU_HOME.fixed * sanctioned; }
  else { const s = SLABS.find(x => units <= x[0]); e = units * s[1]; f = units > 0.5 ? s[2] * sanctioned : 0; }
  const v = e + units * A.adj; return (v * (1 + A.duty / 100) + f) * (1 + A.gst / 100);
}
function bizBill(off, peak, maxKw, sanctioned, key, A, reclaim) {
  const t = INDUSTRY[key], u = off + peak, v = off * t.off + peak * t.peak + u * A.adj;
  return (v * (1 + A.duty / 100) + t.fixedCons + t.fixedKw * Math.max(maxKw, .25 * sanctioned)) * (1 + (reclaim ? 0 : A.gst) / 100);
}
function yearBill(r, kind, A, o) {
  if (o.noBill) return new Array(12).fill(0); const m = []; for (let i = 0; i < 12; i++) { const imp = r.impPeak[i] + r.impOff[i];
    const b = kind === 'home' ? homeBill(imp, r.impPeak[i], o.sanctioned, A, o.sanctioned >= 5, o.prot) : bizBill(r.impOff[i], r.impPeak[i], r.max[i], o.sanctioned, o.tariff, A, o.reclaim);
    const bb = o.buyback ?? A.buyback; m.push((o.flat ? imp * o.flat : b) - (o.exportOk ? r.exp[i] * bb : 0)); } return m;
}
/* ---------- cost of a system ---------- */
const curve = (x, pts) => { if (x <= pts[0][0]) return pts[0][1]; for (let i = 1; i < pts.length; i++) if (x <= pts[i][0]) { const [a, b] = [pts[i-1], pts[i]]; return a[1] + (b[1] - a[1]) * Math.log(x / a[0]) / Math.log(b[0] / a[0]); } return pts[pts.length-1][1]; };
/* installed Rs per watt without battery; the panel part moves with the panel price */
const RS_W = [[1,220],[2,175],[3,150],[5,140],[8,120],[10,115],[15,108],[20,107],[50,93],[100,85],[500,80],[1000,78],[5000,74]];
function capex(kw, batt, kind, A) {
  if (kw <= 0 && batt <= 0) return { pv: 0, batt: 0, hybrid: 0, total: 0 };
  const perW = curve(Math.max(kw, 1), RS_W) + (A.panel - 42), pv = kw * 1000 * perW, hybrid = batt > 0 && kind === 'home' ? kw * A.hybridPerKw : 0, b = batt * (kind === 'home' ? A.batteryKwh : A.bessKwh);
  return { pv, hybrid, batt: b, total: pv + hybrid + b };
}
/* ---------- 25-year money ---------- */
function finance(cost, save1, A, kw) {
  const flows = [-cost.total]; let cum = -cost.total, pay = null, npv = -cost.total, en = 0; const cumA = [cum];
  for (let y = 1; y <= 25; y++) {
    let s = save1 * Math.pow(1 + A.tariffGrowth / 100, y - 1) * Math.pow(1 - A.degradation / 100, y - 1) - A.omPct / 100 * cost.total * Math.pow(1.05, y - 1);
    if (y === Math.round(A.inverterYears) + 1) s -= cost.pv * .15 + cost.hybrid; if (y === Math.round(A.batteryYears) + 1) s -= cost.batt * .6;
    const prev = cum; cum += s; if (pay === null && cum >= 0 && s > 0) pay = y - 1 + (-prev) / s; if (cum < 0) pay = null;
    flows.push(s); cumA.push(cum); npv += s / Math.pow(1 + A.discount / 100, y); en += 1;
  }
  let lo = -.9, hi = 5; const f = r => flows.reduce((t, x, i) => t + x / Math.pow(1 + r, i), 0); let irr = null;
  if (f(lo) > 0 && f(hi) < 0) { for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; f(m) > 0 ? lo = m : hi = m; } irr = (lo + hi) / 2; }
  return { flows, cum: cumA, payback: pay, npv, irr };
}
function lcoe(cost, kwh1, A) { let e = 0, c = cost.total; for (let y = 1; y <= 25; y++) { const d = Math.pow(1 + A.discount / 100, y); e += kwh1 * Math.pow(1 - A.degradation / 100, y - 1) / d; c += A.omPct / 100 * cost.total * Math.pow(1.05, y - 1) / d; if (y === 13) c += (cost.pv * .15 + cost.hybrid + cost.batt * .6) / d; } return e > 0 ? c / e : 0; }

/* try every size and keep the one that fits the goal */
function optimise(q) {
  const { load, pv1, kind, A, o, sizes, batts, goal, budget } = q, base = simulate(load, pv1, 0, 0, { tou: o.tou, cuts: o.cuts, sync: o.sync });
  const gen = o.diesel ? A.diesel : 0, bill0 = yearBill(base, kind, A, o), cost0 = sum(bill0) + base.outDiesel * gen, all = [];
  for (const b of batts) for (const k of sizes) {
    if (k === 0 && b > 0) continue; const s = k === 0 ? base : simulate(load, pv1, k, b, { tou: o.tou, cuts: o.cuts, noExport: !o.exportOk, sync: o.sync });
    const bill = yearBill(s, kind, A, o), cost = capex(k, b, kind, A), save = cost0 - sum(bill) - s.outDiesel * gen, fin = finance(cost, save, A, k);
    all.push({ kw: k, batt: b, sim: s, bill, cost, save, fin });
  }
  const ok = all.filter(x => x.kw > 0 && (!budget || x.cost.total <= budget)), pos = ok.filter(x => x.save > 0);
  all.forEach(x => x.useful = base.imp - x.sim.imp >= .3 * base.imp);          // ignore token systems when ranking by payback
  const big = pos.filter(x => x.useful), quick = big.length ? big : pos.slice().sort((a, b) => a.sim.imp - b.sim.imp).slice(0, 1);
  let best = null; const pick = (a, f) => a.reduce((p, x) => !p || f(x) > f(p) ? x : p, null);
  if (pos.length) best = goal === 'payback' ? pick(quick, x => x.fin.payback === null ? -99 : -x.fin.payback) : goal === 'independent' ? pick(pos, x => -x.sim.imp / x.sim.load - Math.max(0, x.cost.total) * 1e-12 - (x.fin.payback === null ? 1 : 0)) : pick(pos, x => x.fin.npv);
  return { base, bill0, cost0, all, best };
}

/* ---------- day plan: best battery schedule by dynamic programming ---------- */
/* flat > 0 adds a small cost to high grid pull, so charging spreads out and the peak drops */
/* endValue: what a stored unit is worth at midnight. Given, the battery may finish the day lower than it began, because the charge is priced */
function planBattery(load, pv, price, buyback, batt, rateKw, soc0, gridCharge, flat, endValue) {
  const cap = batt * .9, N = 60, st = cap / N, eff = Math.sqrt(.92), H = load.length, INF = 1e15; if (batt <= 0) return null;
  const R = Math.max(1, Math.round(rateKw / st)), top = Math.max(...load, 1e-6), cost = (h, g) => g >= 0 ? g * price[h] : g * buyback; let V = new Float64Array(N + 1), start = clamp(Math.round(soc0 / st), 0, N);
  for (let s = 0; s <= N; s++) V[s] = endValue != null ? -(s - start) * st * eff * endValue : s >= start ? -(s - start) * st * eff * buyback : INF;              // finish with at least the charge it started with
  const act = []; for (let h = H - 1; h >= 0; h--) { const W = new Float64Array(N + 1).fill(INF), a = new Int16Array(N + 1);
    for (let s = 0; s <= N; s++) for (let d = -Math.min(R, s); d <= Math.min(R, N - s); d++) { if (V[s + d] >= INF) continue;
      const e = d * st, ac = d >= 0 ? e / eff : e * eff, g = load[h] - pv[h] + ac; if (d > 0 && !gridCharge && ac > Math.max(0, pv[h] - load[h]) + 1e-9) continue; if (d < 0 && g < -1e-9 && load[h] - pv[h] + ac < Math.min(0, load[h] - pv[h]) - 1e-9) continue;
      const c = cost(h, g) + Math.abs(d) * st * .5 + (flat || 0) * Math.max(0, g) ** 2 / top + V[s + d]; if (c < W[s] - 1e-9) { W[s] = c; a[s] = d; } }      // Rs 0.5 per unit moved, for battery wear
    V = W; act.unshift(a); }
  let s = start; const out = { b: [], soc: [], grid: [], cost: 0 };
  for (let h = 0; h < H; h++) { const d = act[h][s], e = d * st, ac = d >= 0 ? e / eff : e * eff, g = load[h] - pv[h] + ac; s += d; out.b.push(ac); out.soc.push(s * st); out.grid.push(g); out.cost += cost(h, g); }
  out.endGain = (s - start) * st; return out;
}
/* an ordinary hybrid inverter: stores spare sun as it comes and gives it back as soon as the sun is not enough. No forecast, no clock */
function plainInverter(load, pv, batt, rateKw, soc0, cut) {
  const cap = batt * .9, eff = Math.sqrt(.92); let soc = soc0; const out = { b: [], soc: [], grid: [] };
  for (let h = 0; h < load.length; h++) { const n = load[h] - pv[h]; let b = 0; if (n < 0) { b = Math.min(-n, rateKw, (cap - soc) / eff); soc += b * eff; } else { const x = Math.min(n, rateKw, soc * eff); soc -= x / eff; b = -x; } out.b.push(b); out.soc.push(soc); out.grid.push(n + b); }
  return out;
}
const dayCost = (load, pv, price, bb) => { let c = 0; for (let h = 0; h < load.length; h++) { const g = load[h] - pv[h]; c += g >= 0 ? g * price[h] : g * bb; } return c; };
/* put each appliance in the cheapest allowed window, biggest first */
function planAppliances(apps, load, pv, price, bb, flat) {
  const L = load.slice(), res = [], top = Math.max(...load, 1e-6), hump = (a, s) => { let c = 0; for (let k = 0; k < a.hrs; k++) { const h = (s + k) % 24, g = L[h] - pv[h]; c += Math.max(0, g + a.kw) ** 2 - Math.max(0, g) ** 2; } return c * (flat || 0) / top; }; for (const a of apps.slice().sort((x, y) => y.kw * y.hrs - x.kw * x.hrs)) {
    const run = s => { let c = 0; for (let k = 0; k < a.hrs; k++) { const h = (s + k) % 24, g0 = L[h] - pv[h], g1 = g0 + a.kw; c += (g1 >= 0 ? g1 * price[h] : g1 * bb) - (g0 >= 0 ? g0 * price[h] : g0 * bb); } return c; };
    let best = null; for (let s = a.from; s + a.hrs <= a.to; s++) { const c = run(s), t = c + hump(a, s) + Math.abs(s + a.hrs / 2 - 12) * .002 * a.kw * a.hrs * price[0]; if (!best || t < best.t - 1e-9) best = { s, c, t }; }      // near-ties go to the hours closest to noon
    const usual = run(a.usual); for (let k = 0; k < a.hrs; k++) L[(best.s + k) % 24] += a.kw; res.push({ ...a, start: best.s, cost: best.c, usualCost: usual, save: usual - best.c });
  } return { list: res, load: L };
}

/* ---------- forecast model (gradient boosted trees exported from LightGBM) ---------- */
function predictTrees(T, x) { let s = 0; for (const t of T) { let i = 0; while (t[i * 4] >= 0) i = x[t[i * 4]] <= t[i * 4 + 1] ? t[i * 4 + 2] : t[i * 4 + 3]; s += t[i * 4 + 1]; } return s; }
/* wx: arrays for yesterday + following days (24 h each), values stamped at the hour end */
function forecastSun(M, c, wx, doy0) {
  const n = wx.temp.length, clear = [], S = [], g = []; for (let i = 0; i < n; i++) { const s = sunAt(c.lat, c.lon, doy0 + Math.floor((i - .5) / 24), ((i - .5) % 24 + 24) % 24); S.push(s); clear.push(clearsky(s.cz, c.elev)); g.push(wx.ghi[i] || 0); }
  const out = [], lo = [], hi = []; for (let i = 24; i < n; i++) { const d = (i / 24 | 0) * 24; let a = 0, b = 0; const src = i < 48 ? g : out.map((v, k) => v); 
    for (let k = 0; k < 24; k++) { a += d - 24 + k < 24 ? g[d - 24 + k] : out[d - 48 + k]; b += clear[d - 24 + k]; }
    if (clear[i] <= 30) { out.push(0); lo.push(0); hi.push(0); continue; }
    const yk = a / Math.max(b, 1), pv = i - 24 < 24 ? g[i - 24] : out[i - 48], lk = clear[i - 24] > 30 ? pv / clear[i - 24] : yk, doy = doy0 + Math.floor((i - .5) / 24);
    const x = [S[i].cz, clear[i], wx.cloud[i], wx.temp[i], wx.rh[i], lk, yk, S[i].ha, c.elev, Math.sin(2 * Math.PI * doy / 365.25), Math.cos(2 * Math.PI * doy / 365.25)];
    const k = clamp(predictTrees(M.trees, x), 0, 1.25); let j = 0; while (j < M.bins.length && wx.cloud[i] > M.bins[j]) j++; const bd = M.band[j];
    out.push(k * clear[i]); lo.push(Math.max(0, k + bd[0]) * clear[i]); hi.push(Math.min(1.25, k + bd[1]) * clear[i]); }
  return { ghi: out, lo, hi, clear: clear.slice(24), sun: S.slice(24) };
}
/* split sunlight into direct beam and sky light (Erbs), then run it through the panel model */
function ghiToPv(c, ghi, temp, sun, doy0, tilt, az, soiling) {
  return ghi.map((g, i) => { const s = sun[i]; if (g <= 0 || s.cz <= .02) return 0; const doy = doy0 + Math.floor((i - .5) / 24), ex = 1361 * (1 + .033 * Math.cos(2 * Math.PI * doy / 365)) * s.cz, kt = clamp(g / ex, 0, 1);
    const df = kt <= .22 ? 1 - .09 * kt : kt <= .8 ? .9511 - .1604 * kt + 4.388 * kt ** 2 - 16.638 * kt ** 3 + 12.336 * kt ** 4 : .165, dni = Math.min(1000, g * (1 - df) / Math.max(s.cz, .05)); return pvHour(c.lat, s, g, dni, temp[i], tilt, az, soiling); });
}

/* ---------- 10-year overload simulation ---------- */
function rng(seed) { let a = seed >>> 0; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const gauss = r => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
const EV_EVENING = [.35,.2,.1,.05,.03,.02,.02,.03,.04,.04,.04,.04,.04,.04,.04,.05,.08,.25,.5,.75,.95,1,.85,.6], EV_SMART = [.45,.45,.45,.4,.35,.2,.1,.05,.1,.5,.8,1,1,.95,.75,.4,.1,0,0,0,0,0,.05,.35];
const norm = a => { const s = sum(a); return a.map(v => v / s); };
function logistic(now, end, y, n) { const L = x => Math.log(x / (1 - x)), a = L(clamp(now, .002, .998)), b = L(clamp(end, .002, .998)), z = a + (b - a) * y / n; return 1 / (1 + Math.exp(-z)); }
/* each run: draws a real past summer for this city, adds warming, growth, EVs and solar, then counts hours above the transformer rating */
function simulateGrid(p, c, shape, runs, seed) {
  loadCity(c); const r = rng(seed || 11), Y = 11, peak = [], hrs = [], hot = [], rev = [], rvh = []; for (let y = 0; y < Y; y++) { peak.push([]); hrs.push([]); hot.push([]); rev.push([]); rvh.push([]); }
  const evE = norm(EV_EVENING), evS = norm(EV_SMART), ev = evE.map((v, h) => v * (1 - p.smart) + evS[h] * p.smart), limit = p.kva * p.pf, base = p.baseKwh, hod = new Array(24).fill(0); let nHod = 0; const pv = p.pvShape;
  for (let k = 0; k < runs; k++) {
    const g = p.growth / 100 + gauss(r) * .008, evEnd = clamp(p.evEnd * Math.exp(gauss(r) * .2), .002, .98), solEnd = clamp(p.solarEnd * Math.exp(gauss(r) * .12), .002, .98), warm = p.warming / 10 * (1 + gauss(r) * .3);
    for (let y = 0; y < Y; y++) {
      const yr = (r() * 25) | 0, evs = logistic(p.evNow, evEnd, y, 10) * p.homes * p.evPerHome, sol = logistic(p.solarNow, solEnd, y, 10) * p.homes * p.solarKw, bat = logistic(Math.max(p.battNow, .002), Math.max(p.battEnd, .002), y, 10) * p.homes * p.battKwh, gr = Math.pow(1 + g, y), ac = p.acKw * p.homes * Math.min(1.6, Math.pow(1 + p.acGrowth / 100, y));
      let mx = 0, hh = 0, hd = 0, run = 0, carry = 0, back = 0, bh = 0;
      for (let d = 120; d < 273; d++) { let tm = c.H[yr * 365 + d] + warm * y + p.heatShift; if (tm >= c.hot_thr) { hd++; run++; } else run = 0; const soak = Math.min(run, 5) * .02, noise = 1 + gauss(r) * .04, we = (d % 7) >= 5 ? 1 : 0, cl = clamp(.82 + gauss(r) * .14, .25, 1);
        let soc = Math.min(bat * .9, carry); const net = [];
        for (let h = 0; h < 24; h++) { const t = tm - 11 * (1 - Math.cos((h - 15) / 24 * 2 * Math.PI)) / 2, cool = clamp((t - 24) / 18, 0, 1.15) * (1 + soak); let L = p.homes * base * shape[we][h] * gr * noise + ac * cool * AC_USE[h] * noise + evs * p.evKwh * ev[h] + (p.other ? p.other[h] * gr * noise : 0); net.push(L - sol * pv[h] * cl); }
        for (let h = 0; h < 24; h++) if (net[h] < 0) { const x = Math.min(-net[h], bat * .5, bat * .9 - soc); soc += x; net[h] += x; }
        if (bat > 0 && soc > 0) { let lo = 0, hi = 1e6; for (let q = 0; q < 24; q++) { const mid = (lo + hi) / 2; let e = 0; for (let h = 16; h < 24; h++) e += clamp(net[h] - mid, 0, bat * .5); e > soc * .92 ? lo = mid : hi = mid; } for (let h = 16; h < 24; h++) { const x = clamp(net[h] - hi, 0, bat * .5); net[h] -= x; soc -= x / .92; } }
        carry = Math.max(0, soc) * .3; for (let h = 0; h < 24; h++) { if (net[h] > mx) mx = net[h]; if (net[h] > limit) { hh++; hod[h]++; nHod++; } if (-net[h] > back) back = -net[h]; if (-net[h] > limit) bh++; } }
      peak[y].push(mx / limit); hrs[y].push(hh); hot[y].push(hd); rev[y].push(back / limit); rvh[y].push(bh); }
  }
  const qs = (a, q) => { const b = a.slice().sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(q * b.length))]; }, mean = a => sum(a) / a.length;
  return { years: peak.map((_, y) => ({ y, p10: qs(peak[y], .1), p50: qs(peak[y], .5), p90: qs(peak[y], .9), risk: mean(peak[y].map(v => v > 1 ? 1 : 0)), hours: mean(hrs[y]), h90: qs(hrs[y], .9), hot: mean(hot[y]), back50: qs(rev[y], .5), back90: qs(rev[y], .9), backRisk: mean(rev[y].map(v => v > 1 ? 1 : 0)), backHours: mean(rvh[y]) })), hod: hod.map(v => nHod ? v / nHod : 0), limit };
}

const API = { billDay, CROPS, tubewell, homeLoadMonths, makePlace, placeFromWeather, DAYS, MONTH_OF_DAY, DEFAULTS, SLABS, TOU_HOME, INDUSTRY, PEAK_START, isPeak, SHIFTS, AC_USE, EV_EVENING, EV_SMART, RS_W, sum, clamp, norm, curve, logistic, sunAt, clearsky, pvHour, loadCity, pvYear, monthly, homeLoad, coolFactor, coolNeed, bizLoad, simulate, homeBill, bizBill, yearBill, capex, finance, lcoe, optimise, planBattery, plainInverter, dayCost, planAppliances, predictTrees, forecastSun, ghiToPv, simulateGrid, unpack };
if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.Engine = API;
})(typeof window !== 'undefined' ? window : globalThis);
