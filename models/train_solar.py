"""Solar forecast model: weather forecast -> sunlight on the ground -> PV output.
Trained on 2024, tested on all of 2025. Six cities are never seen in training.
Also packs the per-city data the app needs."""
import json, sys, base64, numpy as np, pandas as pd, lightgbm as lgb
from scipy.interpolate import RegularGridInterpolator
from shapely.geometry import Point, Polygon
from sklearn.linear_model import LinearRegression
from solar_engine import *
raw, prov, out_model, out_city, out_grid = sys.argv[1:6]
D = json.load(open(raw)); C = D['cities']
HELD = ['Multan','Gwadar','Sialkot','Larkana','Abbottabad','Gilgit']
F = ['cosz','clear','cloud','temp','rh','lag_kt','yday_kt','hour_angle','elev','sin_doy','cos_doy']
fr = []
for n, la, lo in C:
    o = D['om'][n]; g = np.array(o['shortwave_radiation'], float); N = len(g)
    cz, ha, dec, doy = sun(la, lo, N); cs = clearsky(cz, o['elev']); k = np.where(cs > 30, g/np.maximum(cs, 1), np.nan)
    f = pd.DataFrame(dict(city=n, h=np.arange(N), ghi=g, cosz=cz, clear=cs, cloud=o['cloud_cover'], temp=o['temperature_2m'], rh=o['relative_humidity_2m'], hour_angle=ha, elev=o['elev'],
        sin_doy=np.sin(2*np.pi*doy/365.25), cos_doy=np.cos(2*np.pi*doy/365.25)))
    f['lag_kt'] = pd.Series(k).shift(24).values
    dg, dc = g.reshape(-1, 24).sum(1), cs.reshape(-1, 24).sum(1); f['yday_kt'] = np.repeat(np.r_[np.nan, (dg/dc)[:-1]], 24)
    f['lag_kt'] = f.lag_kt.fillna(f.yday_kt); f['kt'] = k; f['persist'] = f.lag_kt*f.clear
    fr.append(f)
A = pd.concat(fr, ignore_index=True); day = A.clear > 30
Y24 = 366*24
tr = A[day & (A.h < Y24) & ~A.city.isin(HELD)].dropna(); te = A[(A.h >= Y24)]
m = lgb.LGBMRegressor(n_estimators=160, learning_rate=0.08, num_leaves=31, min_child_samples=80, reg_lambda=3, subsample=.8, subsample_freq=1, colsample_bytree=.9, random_state=7, verbose=-1, n_jobs=2)
m.fit(tr[F], tr.kt, sample_weight=tr.clear)
te = te.copy(); d = te.clear > 30
te['pred'] = 0.0; te.loc[d, 'pred'] = np.clip(m.predict(te.loc[d, F]), 0, 1.25)*te.clear[d]
te['simple'] = te.clear*(1 - 0.75*(te.cloud/100)**3.4)      # Kasten-Czeplak cloud formula
def met(q, c): q = q[q.clear > 30]; e = q[c].fillna(0) - q.ghi; return dict(mae=float(e.abs().mean()), rmse=float((e**2).mean()**.5), r2=float(1-(e**2).sum()/((q.ghi-q.ghi.mean())**2).sum()), nmae=float(e.abs().sum()/q.ghi.sum()))
S = {'seen': te[~te.city.isin(HELD)], 'unseen': te[te.city.isin(HELD)]}
M = {s: {'Same as yesterday': met(q, 'persist'), 'Cloud formula': met(q, 'simple'), 'Gradient boosting': met(q, 'pred')} for s, q in S.items()}
dd = te.groupby(['city', te.h//24])[['ghi','pred','persist']].sum(); daily = {k: float((dd[k]-dd.ghi).abs().sum()/dd.ghi.sum()) for k in ('pred','persist')}
percity = {n: met(te[te.city == n], 'pred') for n, *_ in C}
# 10-90% error band by cloud amount, learned on 2024 cross-city residuals, checked on 2025
trd = tr.assign(e=(tr.kt - m.predict(tr[F]))); bins = [-1, 10, 40, 70, 90, 101]
band = [[float(x.e.quantile(.1)), float(x.e.quantile(.9))] for _, x in trd.groupby(pd.cut(trd.cloud, bins), observed=False)]
t2 = te[d].copy(); ix = pd.cut(t2.cloud, bins, labels=False).astype(int); r = t2.kt - t2.pred/t2.clear
cover = float(((r >= np.array(band)[ix, 0]) & (r <= np.array(band)[ix, 1])).mean())
def tree(t):
    o = []
    def rec(n):
        i = len(o); o.append(None)
        if 'leaf_value' in n: o[i] = [-1, round(n['leaf_value'], 6), 0, 0]
        else:
            assert n['decision_type'] == '<='
            l = rec(n['left_child']); r = rec(n['right_child']); o[i] = [n['split_feature'], float('%.7g' % n['threshold']), l, r]
        return i
    rec(t['tree_structure']); return [x for n in o for x in n]
T = [tree(t) for t in m.booster_.dump_model()['tree_info']]
imp = m.booster_.feature_importance('gain'); imp = {k: round(float(v/imp.sum()), 4) for k, v in zip(F, imp)}
smp = te[d].sample(60, random_state=1)
json.dump(dict(features=F, trees=T, metrics=M, daily=daily, percity=percity, held_out=HELD, band=band, bins=bins[1:-1], coverage=cover, importance=imp, n_train=len(tr), n_test=int(d.sum()),
    check=dict(x=smp[F].round(8).values.tolist(), y=m.predict(smp[F]).tolist())), open(out_model, 'w'), separators=(',', ':'))
for s in M: print(s); print(pd.DataFrame(M[s]).T.round(3))
print('daily', daily, 'coverage', round(cover, 3), 'train/test', len(tr), int(d.sum())); print(imp)
# ---- per-city pack
b64 = lambda a: base64.b64encode(np.clip(np.round(a), 0, 255).astype('uint8').tobytes()).decode()
city, reg = {}, []
days = pd.date_range('2001-01-01', '2025-12-31'); JJ = (days.month >= 5) & (days.month <= 9)
for n, la, lo in C:
    o = D['om'][n]; s = slice(Y24, Y24+8760); g, dn, t, cl, rh = [np.array(o[k], float)[s] for k in ('shortwave_radiation','direct_normal_irradiance','temperature_2m','cloud_cover','relative_humidity_2m')]
    h = D['heat'][n]; tm = np.array(h['t'], float); gg = np.array(h['g'], float); tm[tm < -90] = np.nan; gg[gg < -90] = np.nan
    tm = pd.Series(tm, days).interpolate(); gg = pd.Series(gg, days).interpolate()
    om = pd.Series(np.array(o['temperature_2m'], float).reshape(-1, 24).max(1), pd.date_range('2024-01-01', '2025-12-31'))
    off = float((om - tm.reindex(om.index))[lambda x: (x.index.month >= 5) & (x.index.month <= 9)].mean()); tm = tm + off
    yr = gg.groupby(gg.index.year).mean(); base = tm[JJ]; thr = float(base.quantile(.95)); hot = (tm >= thr).groupby(tm.index.year).sum()
    trend = float(np.polyfit(hot.index, hot.values, 1)[0]*10); ttrend = float(np.polyfit(hot.index, base.groupby(base.index.year).mean().values, 1)[0]*10)
    cut = tm[~((tm.index.month == 2) & (tm.index.day == 29))]
    best = max(((pv_per_kwp(la, lo, g, dn, t, ti).sum(), ti) for ti in range(0, 51, 1)))
    cf = float(yr.mean()/yr[2025]); y_ = best[0]*cf; reg.append((yr.mean(), float(np.mean(t)), la, y_, n))
    city[n] = dict(lat=la, lon=lo, elev=o['elev'], clim=round(cf, 4), ghi25=round(float(yr.mean()), 3), p90=round(float(1 - 1.2816*yr.std()/yr.mean()), 4), tilt=best[1], yield_=round(y_),
        hot_thr=round(thr, 1), hot_days=round(float(hot.mean()), 1), hot_trend=round(trend, 2), tmax_trend=round(ttrend, 2), tmax_rec=round(float(tm.max()), 1), heat_offset=round(off, 2),
        g=b64(g/5), d=b64(dn/5), t=b64((t+30)*3), c=b64(cl), r=b64(rh), heat=b64((cut.values+30)*3))
# yield from sunlight, air temperature (physics: -0.3% per degree) and latitude; only the last part is fitted.
# Gilgit and Skardu sit in deep valleys that NASA's 1-degree grid cannot see, so they are left out of the fit.
fitc = [x for x in reg if x[4] not in ('Gilgit','Skardu')]
X_ = np.array([[x[2]] for x in fitc]); base_ = np.array([365*x[0]*(1 - 0.003*(x[1]-25)) for x in fitc]); Y_ = np.array([x[3] for x in fitc])
Rg = LinearRegression().fit(X_, Y_/base_); r2 = float(1 - ((Rg.predict(X_)*base_ - Y_)**2).sum()/((Y_-Y_.mean())**2).sum())
from sklearn.model_selection import cross_val_predict, LeaveOneOut
cve = float(np.mean(np.abs(cross_val_predict(LinearRegression(), X_, Y_/base_, cv=LeaveOneOut())*base_ - Y_)/Y_))
print('yield map model R2', round(r2, 3), 'leave-one-city-out error', round(cve, 4), Rg.coef_, Rg.intercept_)
json.dump(dict(cities=city, perf=PERF), open(out_city, 'w'), separators=(',', ':'))
for n, c in city.items(): print(f"{n:22s} yield {c['yield_']} tilt {c['tilt']} ghi {c['ghi25']} clim {c['clim']} p90 {c['p90']} hot {c['hot_days']} trend {c['hot_trend']}/dec T {c['tmax_trend']} rec {c['tmax_rec']} off {c['heat_offset']}")
# ---- national tiles
P = json.load(open(prov)); polys = [(k, Polygon(r)) for k, v in P.items() for r in v]
MON = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC']
def interp(p, key):
    a = {(round(x, 3), round(y, 3)): v[key] for x, y, v in D['grid'][p]}; xs = sorted({k[0] for k in a}); ys = sorted({k[1] for k in a})
    z = np.array([[a.get((x, y), np.nan) for x in xs] for y in ys]); assert not np.isnan(z).any(), (p, key)
    return RegularGridInterpolator((ys, xs), z, bounds_error=False, fill_value=None)
I = {(p, k): interp(p, k) for p in ('ALLSKY_SFC_SW_DWN','T2M_MAX','T2M') for k in MON+['ANN']}
I[('CLOUD_AMT','ANN')] = interp('CLOUD_AMT', 'ANN')
S_ = 0.5; tiles = []
for la in np.arange(23.75, 37.3, S_):
    for lo in np.arange(60.75, 77.6, S_):
        sq = Polygon([(lo-S_/2, la-S_/2), (lo+S_/2, la-S_/2), (lo+S_/2, la+S_/2), (lo-S_/2, la+S_/2)]); ar = [(sq.intersection(p).area, k) for k, p in polys]; tot = sum(a for a, _ in ar)
        if tot < 0.42*S_*S_: continue
        q = (la, lo); gm = [round(float(I[('ALLSKY_SFC_SW_DWN', k)](q).item()), 2) for k in MON]; ga = float(I[('ALLSKY_SFC_SW_DWN', 'ANN')](q).item()); tmn = float(I[('T2M', 'ANN')](q).item())
        tiles.append([lo, la, max(ar)[1], round(ga, 2), gm, round(float(I[('T2M_MAX', 'ANN')](q).item()), 1), [round(float(I[('T2M', k)](q).item()), 1) for k in MON], round(tmn, 1), round(365*ga*(1 - 0.003*(tmn-25))*float(Rg.predict([[la]])[0])), round(float(I[('CLOUD_AMT', 'ANN')](q).item()))])
json.dump(dict(step=S_, tiles=tiles, yield_model=dict(coef=Rg.coef_.tolist(), intercept=float(Rg.intercept_), r2=r2, loo_error=cve)), open(out_grid, 'w'), separators=(',', ':'))
print(len(tiles), 'tiles'); z = pd.DataFrame(tiles, columns='lo la prov ga gm tmax tm tmean y cl'.split()); print(z.groupby('prov')[['ga','tmax','tmean','y','cl']].agg(['mean','max']).round(1).to_string())
