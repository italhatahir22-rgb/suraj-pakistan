/* Small helpers: formatting, inputs, charts. */
const E_ = window.Engine, $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (x, d = 0) => Number(x).toLocaleString('en-PK', { maximumFractionDigits: d, minimumFractionDigits: 0 }).replace(/,/g, ',');
const en = (x, d = 0) => Number(x).toLocaleString('en-US', { maximumFractionDigits: d });
/* rupees in lakh and crore */
const rs = x => { const s = x < 0 ? '\u2212' : '', a = Math.abs(x); return s + 'Rs ' + (a >= 1e7 ? en(a / 1e7, a >= 1e8 ? 1 : 2) + ' crore' : a >= 1e5 ? en(a / 1e5, a >= 1e6 ? 1 : 2) + ' lakh' : en(Math.round(a / 10) * 10)); };
const kw = x => x >= 1000 ? en(x / 1000, 2) + ' MW' : en(x, x < 20 ? 1 : 0) + ' kW', kwh = x => x >= 1000 ? en(x / 1000, 1) + ' MWh' : en(x, 0) + ' kWh';
const hour = h => { h = ((h % 24) + 24) % 24; return (h % 12 || 12) + (h < 12 ? 'am' : 'pm'); }, MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'], MONL = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('suraj.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('suraj.' + k, JSON.stringify(v)); } catch {} } };
const A = { ...E_.DEFAULTS, ...store.get('assume', {}) };
const CITY = window.CITIES.cities, CORE = window.CORE, NAMES = Object.keys(CITY);
const tip = $('#tip');
function showTip(html, x, y) { tip.innerHTML = html; tip.classList.add('on'); const r = tip.getBoundingClientRect(); tip.style.left = Math.max(6, Math.min(innerWidth - r.width - 6, x + 14)) + 'px'; tip.style.top = (y - r.height - 12 < 4 ? y + 18 : y - r.height - 12) + 'px'; }
const hideTip = () => tip.classList.remove('on');
const css = v => v.startsWith('--') ? `var(${v})` : v;

/* ---- inputs ---- */
const paintRange = e => e.style.setProperty('--p', (e.value - e.min) / (e.max - e.min) * 100 + '%');
addEventListener('input', e => { if (e.target.type === 'range') paintRange(e.target); }, true);
function field(p, f, S) {
  const id = p + '-' + f.id, v = S[f.id], help = f.help ? `<small>${f.help}</small>` : '';
  if (f.type === 'seg') return `<div class="f"><span class="lab" id="${id}-l">${f.label}</span><div class="seg" role="group" aria-labelledby="${id}-l" data-f="${f.id}">${f.opts.map(o => `<button type="button" data-v="${esc(o[0])}" aria-pressed="${String(v) === String(o[0])}">${o[1]}</button>`).join('')}</div>${help}</div>`;
  if (f.type === 'select') return `<div class="f"><label for="${id}">${f.label}</label><select id="${id}" data-f="${f.id}">${f.opts.map(o => `<option value="${esc(o[0])}"${String(v) === String(o[0]) ? ' selected' : ''}>${o[1]}</option>`).join('')}</select>${help}</div>`;
  if (f.type === 'number') return `<div class="f"><label for="${id}">${f.label}</label><input type="number" inputmode="decimal" id="${id}" data-f="${f.id}" value="${v}" min="${f.min}" max="${f.max}" step="${f.step || 1}">${help}</div>`;
  if (f.type === 'check') return `<label class="check"><input type="checkbox" id="${id}" data-f="${f.id}"${v ? ' checked' : ''}>${f.label}</label>`;
  return `<div class="f"><label for="${id}">${f.label}<output for="${id}">${f.fmt(v)}</output></label><input type="range" id="${id}" data-f="${f.id}" min="${f.min}" max="${f.max}" step="${f.step || 1}" value="${v}" style="--p:${(v - f.min) / (f.max - f.min) * 100}%">${help}</div>`;
}
function bindFields(root, fields, S, key, onchange) {
  const byId = Object.fromEntries(fields.map(f => [f.id, f])); let t; const go = () => { clearTimeout(t); t = setTimeout(() => { store.set(key, S); onchange(); }, 60); };
  root.addEventListener('input', e => { const el = e.target.closest('[data-f]'), f = el && byId[el.dataset.f]; if (!f || el.classList.contains('seg')) return;
    if (f.type === 'check') S[f.id] = el.checked; else if (f.type === 'select') S[f.id] = f.num ? +el.value : el.value; else { if (el.value === '' || isNaN(+el.value)) return; S[f.id] = E_.clamp(+el.value, f.min, f.max); }
    if (f.fmt) el.parentNode.querySelector('output').textContent = f.fmt(S[f.id]); go(); });
  root.addEventListener('click', e => { const b = e.target.closest('.seg[data-f] button'); if (!b) return; const s = b.parentNode, f = byId[s.dataset.f]; if (!f) return; $$('button', s).forEach(x => x.setAttribute('aria-pressed', x === b)); S[f.id] = f.num ? +b.dataset.v : b.dataset.v; go(); });
}
const cityField = { id: 'city', type: 'select', label: 'City or nearest city', opts: NAMES.slice().sort().map(n => [n, n]) };

/* ---- charts ----
   chart(el, {x:[labels], series:[{name,type:'line'|'bar'|'area'|'band',data,lo,hi,color,dash}], fmt, height, unit, every, mark}) */
const ticks = (lo, hi, n) => { const s = (hi - lo) / n, p = Math.pow(10, Math.floor(Math.log10(s))), k = [1, 2, 2.5, 5, 10].find(k => k * p >= s) * p, o = []; for (let v = Math.ceil(lo / k - 1e-9) * k; v <= hi + k * .001; v += k) o.push(Math.abs(v) < k / 1e6 ? 0 : v); return o; };
const charts = new Map(), ro = new ResizeObserver(es => es.forEach(e => { const c = charts.get(e.target); if (c && Math.abs(c.w - e.contentRect.width) > 1) c.draw(); }));
function chart(box, o) {
  if (typeof box === 'string') box = $(box); if (!box) return; const n = o.x.length, fmt = o.fmt || (v => en(v, 1));
  const named = o.series.filter(s => s.name && !s.hide);
  box.innerHTML = `<div class="chartbox">${o.title ? `<h3>${o.title}${o.sub ? `<small>${o.sub}</small>` : ''}</h3>` : ''}${named.length > 1 ? `<div class="leg">${named.map(s => `<span><i class="${s.type === 'line' ? 'ln' : ''}" style="background:${css(s.color)};${s.type === 'band' ? 'opacity:' + (s.op || .35) : ''}"></i>${s.name}</span>`).join('')}</div>` : ''}<svg class="ch" role="img" aria-label="${esc((o.title || '') + '. Use the table button for the numbers.')}"></svg><details class="tbl"><summary>Table</summary><div class="scroll"></div></details></div>`;
  const svg = $('svg', box), st = { w: 0 };
  $('details', box).addEventListener('toggle', e => { if (e.target.open) $('.scroll', box).innerHTML = `<table><tr><th>${o.xName || ''}</th>${named.map(s => `<th class="n">${s.name}</th>`).join('')}</tr>${o.x.map((l, i) => `<tr><td>${l}</td>${named.map(s => `<td class="n">${s.type === 'band' ? fmt(s.lo[i]) + ' to ' + fmt(s.hi[i]) : s.data[i] == null ? '' : fmt(s.data[i])}</td>`).join('')}</tr>`).join('')}</table>`; });
  st.draw = () => {
    const W = Math.max(240, svg.clientWidth || 600), H = o.height || 260; st.w = W; const bars = o.series.filter(s => s.type === 'bar'), stack = o.stack !== false; let lo = o.min ?? 0, hi = o.max ?? 0;
    for (let i = 0; i < n; i++) { let p = 0, m = 0; for (const s of o.series) { if (s.type === 'band') { hi = Math.max(hi, s.hi[i]); lo = Math.min(lo, s.lo[i]); continue; } const v = s.data[i]; if (v == null) continue; if (s.type === 'bar' && stack) v >= 0 ? p += v : m += v; else { hi = Math.max(hi, v); lo = Math.min(lo, v); } } hi = Math.max(hi, p); lo = Math.min(lo, m); }
    if (o.max == null) hi *= n <= 4 ? 1.13 : 1.06; if (lo < 0 && o.min == null) lo *= 1.08; if (hi === lo) hi = lo + 1; const tk = ticks(lo, hi, 4), tl = tk.map(v => o.yfmt ? o.yfmt(v) : fmt(v)), L = Math.max(...tl.map(t => t.length)) * 7.2 + 12, R = o.right || 8, T = 12, B = 28, X = bars.length || o.slot, iw = W - L - R, ih = H - T - B;
    const px = i => X ? L + iw * (i + .5) / n : L + iw * i / Math.max(1, n - 1), py = v => T + ih * (1 - (v - lo) / (hi - lo)); let g = '';
    tk.forEach((v, i) => g += `<line x1="${L}" x2="${W - R}" y1="${py(v)}" y2="${py(v)}" stroke="var(${v === 0 ? '--soft' : '--line'})" stroke-width="${v === 0 ? 1.2 : 1}"/><text x="${L - 8}" y="${py(v) + 4.5}" text-anchor="end">${tl[i]}</text>`);
    const maxL = Math.max(...o.x.map(t => String(t).length)) * 7.4 + 12, ev = o.every && iw / (n / o.every) >= maxL ? o.every : Math.max(o.every || 1, Math.ceil(maxL / (iw / n))); o.x.forEach((t, i) => { if (i % ev === 0 && (X || i === n - 1 || px(n - 1) - px(i) >= maxL * 1.1)) g += `<text x="${px(i)}" y="${H - 7}" text-anchor="${!X && i === 0 ? 'start' : !X && i === n - 1 ? 'end' : 'middle'}">${t}</text>`; });
    if (o.shade) for (const [a, b, t] of o.shade) { const x0 = L + iw * a / n, x1 = L + iw * b / n; g += `<rect x="${x0}" y="${T}" width="${x1 - x0}" height="${ih}" fill="var(--c-red)" opacity=".09"/><text x="${(x0 + x1) / 2}" y="${T + 12}" text-anchor="middle">${t}</text>`; }
    const path = (d, f) => { let s = '', on = false; d.forEach((v, i) => { if (v == null) { on = false; return; } s += (on ? 'L' : 'M') + px(i).toFixed(1) + ' ' + py(v).toFixed(1); on = true; }); return s; };
    for (const s of o.series) if (s.type === 'band') g += `<path d="${path(s.hi)}${s.lo.map((v, i) => [v, i]).reverse().map(([v, i]) => 'L' + px(i).toFixed(1) + ' ' + py(v).toFixed(1)).join('')}Z" fill="${css(s.color)}" opacity="${s.op || .2}"/>`;
    for (const s of o.series) if (s.type === 'area') g += `<path d="${path(s.data)}L${px(n - 1)} ${py(0)}L${px(0)} ${py(0)}Z" fill="${css(s.color)}" opacity=".28"/><path d="${path(s.data)}" fill="none" stroke="${css(s.color)}" stroke-width="2"/>`;
    if (bars.length) { const slot = iw / n, bw = Math.min(n <= 4 ? 96 : stack ? 34 : 46, slot * (n > 20 ? .78 : .66)), k = stack ? 1 : bars.length; for (let i = 0; i < n; i++) { let p = 0, m = 0; bars.forEach((s, j) => { const v = s.data[i]; if (!v) return; let a, b; if (stack) { if (v >= 0) { a = p; p += v; b = p; } else { b = m; m += v; a = m; } } else { a = Math.min(0, v); b = Math.max(0, v); }
      const y1 = py(b), y0 = py(a), h = Math.max(.8, y0 - y1 - (stack && bars.length > 1 ? 1.5 : 0)), w = Math.max(1, stack ? bw : bw / k - 2), x = stack ? px(i) - bw / 2 : px(i) - bw / 2 + j * (bw / k) + 1; g += `<rect x="${x.toFixed(1)}" y="${y1.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(2.5, w / 4)}" fill="${css((s.colors && s.colors[i]) || s.color)}"/>`; if (n <= 4 && bars.length === 1) g += `<text class="l" x="${px(i)}" y="${(y1 - 6).toFixed(1)}" text-anchor="middle">${fmt(v)}</text>`; }); } }
    for (const s of o.series) if (s.type === 'line') { g += `<path d="${path(s.data)}" fill="none" stroke="${css(s.color)}" stroke-width="${s.w || 2.4}" stroke-linejoin="round" ${s.dash ? 'stroke-dasharray="5 5"' : ''}/>`; if (s.end) g += `<text class="l" x="${px(n - 1) + 6}" y="${py(s.data[n - 1]) + 4}">${s.end}</text>`; }
    if (o.ref != null) g += `<line x1="${L}" x2="${W - R}" y1="${py(o.ref)}" y2="${py(o.ref)}" stroke="var(--c-red)" stroke-width="1.6" stroke-dasharray="6 4"/><text x="${L + 6}" y="${py(o.ref) - 6}" style="fill:var(--c-red)">${o.refLabel || ''}</text>`;
    if (o.mark != null && o.mark >= 0) { const s = o.series[o.markSeries || 0], v = s.data[o.mark]; g += `<circle cx="${px(o.mark)}" cy="${py(v)}" r="6" fill="var(--sun)" stroke="var(--ink)" stroke-width="2"/><text class="l" x="${px(o.mark)}" y="${py(v) - 13}" text-anchor="${o.mark > n * .75 ? 'end' : o.mark < n * .2 ? 'start' : 'middle'}">${o.markLabel || ''}</text>`; }
    g += `<line class="cx" y1="${T}" y2="${T + ih}" stroke="var(--ink)" stroke-width="1" opacity="0"/>`; svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('height', H); svg.innerHTML = g;
    const cx = $('.cx', svg); svg.onpointermove = e => { const r = svg.getBoundingClientRect(), x = e.clientX - r.left, i = E_.clamp(X ? Math.floor((x - L) / iw * n) : Math.round((x - L) / iw * (n - 1)), 0, n - 1); cx.setAttribute('x1', px(i)); cx.setAttribute('x2', px(i)); cx.setAttribute('opacity', X ? 0 : .5);
      showTip(`<b>${o.tipX ? o.tipX(i) : o.x[i]}</b>${named.map(s => { const v = s.type === 'band' ? fmt(s.lo[i]) + ' to ' + fmt(s.hi[i]) : s.data[i] == null ? null : fmt(s.data[i]); return v == null ? '' : `<br><i style="background:${css(s.color)}"></i>${s.name}: ${v}`; }).join('')}`, e.clientX, e.clientY); }; svg.onpointerleave = () => { hideTip(); cx.setAttribute('opacity', 0); };
  };
  charts.set(svg, st); ro.observe(svg); st.draw();
}
/* colour ramps */
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t)), hx = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const ramp = cs => { const c = cs.map(hx); return t => { t = E_.clamp(t, 0, 1) * (c.length - 1); const i = Math.min(c.length - 2, t | 0); return 'rgb(' + mix(c[i], c[i + 1], t - i).join(',') + ')'; }; };
const R_SUN = ['#fff3c4', '#ffd15c', '#f59b1c', '#c65a10', '#7a2a0c'], R_HEAT = ['#fde6dc', '#f4a98e', '#e0604c', '#b02330', '#640c22'], R_PV = ['#dcf4f2', '#8fd5d6', '#35a6b4', '#12708f', '#0b3b66'], R_PICK = ['#e6ebfb', '#a9bbf5', '#5f7fe6', '#1d43c6', '#0d226e'];
const gradient = r => `linear-gradient(90deg,${r.join(',')})`;
/* map drawing */
const MAPW = 760, MX = lo => (lo - 60.6) / 17.2 * MAPW, MAPH = 17.2 && Math.round(MAPW * 14 / 17.2 * 1.16), MY = la => (37.3 - la) / 14 * MAPH;
const outline = (sw = 1.2, col = 'var(--soft)') => Object.entries(CORE.provinces).map(([n, ps]) => ps.map(r => `<path d="${r.map((p, i) => (i ? 'L' : 'M') + MX(p[0]).toFixed(1) + ' ' + MY(p[1]).toFixed(1)).join('')}Z" fill="none" stroke="${col}" stroke-width="${sw}" ${n === 'Azad Kashmir' || n === 'Gilgit-Baltistan' ? '' : ''}stroke-linejoin="round"/>`).join('')).join('');
function tileMap(colour, opts = {}) { const s = CORE.grid.step, w = MAPW * s / 17.2 - 2, h = MAPH * s / 14 - 2; return CORE.grid.tiles.map((t, i) => `<rect data-i="${i}" x="${(MX(t[0] - s / 2) + 1).toFixed(1)}" y="${(MY(t[1] + s / 2) + 1).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="${colour(t, i)}"/>`).join(''); }
