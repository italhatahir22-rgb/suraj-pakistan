"""Two next-day demand models from PRECON (31 Lahore homes, Jun 2018 to May 2019, LUMS, CC0) and Lahore weather.
  meter: for homes with hourly readings. A blend of ridge regression and boosted trees.
  bill:  for homes that only know a summer bill and a winter bill. Linear by hour of day; this one runs in the browser.
Choices (blend weight, tree count, ridge strength) are made on March 2019 after fitting to February. Everything is then refitted to the
end of March, and April and May 2019, never used for any choice, are scored once.
Usage: python train_demand_v3.py hourly.csv wx_lahore_2018.csv ../data/demand_model.json"""
import json, sys, numpy as np, pandas as pd, lightgbm as lgb
from sklearn.linear_model import Ridge
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import make_pipeline
hourly, wxf, out = sys.argv[1:4]
old = json.load(open(out))
H = pd.read_csv(hourly, parse_dates=['time']); W = pd.read_csv(wxf, parse_dates=['time']).set_index('time')
H = H[(H.time >= '2018-06-01') & (H.time < '2019-06-01')]
W['cool'] = np.where(W.temp > 25, np.maximum(0, W.temp - 25 + .08 * (W.rh - 40)), 0)
dn = W.index.normalize(); onto = lambda s: s.reindex(dn).values
dc, dt = W.cool.resample('D').sum(), W.temp.resample('D').mean()
W['day_max'], W['day_cool'], W['day_mean'] = onto(W.temp.resample('D').max()), onto(dc), onto(dt)
W['yday_cool'] = onto(dc.shift(1)); W['cool_wk'] = onto(dc.rolling(7, min_periods=5).mean().shift(1)); W['cool_mo'] = onto(dc.rolling(30, min_periods=10).mean().shift(1)); W['mean_mo'] = onto(dt.rolling(30, min_periods=10).mean().shift(1)); W['mean_wk'] = onto(dt.rolling(7, min_periods=5).mean().shift(1))
def feats(y):
    X = pd.DataFrame({'y': y}).join(W); d = X.index.normalize(); day = y.resample('D').mean(); on = lambda s: s.reindex(d).values
    X['lag24'], X['lag48'], X['lag168'] = y.shift(24), y.shift(48), y.shift(168)
    X['week_same_hour'] = pd.concat([y.shift(24 * k) for k in range(1, 8)], axis=1).mean(axis=1, skipna=False)
    X['month_same_hour'] = pd.concat([y.shift(24 * k) for k in range(1, 29)], axis=1).mean(axis=1).where(y.shift(24 * 14).notna())
    X['yesterday_mean'] = on(day.shift(1)); X['week_mean'] = on(day.rolling(7, min_periods=5).mean().shift(1)); X['level'] = on(day.rolling(30, min_periods=20).mean().shift(1))
    X['hour'], X['weekend'] = X.index.hour, (X.index.dayofweek >= 5).astype(int); return X
houses = sorted(H.house.unique())
X = pd.concat([feats(H[H.house == h].set_index('time').kw.asfreq('h')).assign(house=h) for h in houses])
need = ['y', 'lag24', 'lag48', 'lag168', 'week_same_hour', 'month_same_hour', 'yesterday_mean', 'week_mean', 'level']
X = X.dropna(subset=need).copy(); X['cool_vs_mo'] = X.day_cool - X.cool_mo; X['cool_vs_wk'] = X.day_cool - X.cool_wk; X['temp_vs_mo'] = X.day_mean - X.mean_mo; X['temp_vs_wk'] = X.day_mean - X.mean_wk; X['yday_vs'] = X.day_cool - X.yday_cool

folds = [('2018-07-01', '2018-08-15'), ('2018-08-15', '2018-10-01'), ('2018-10-01', '2018-11-15'), ('2018-11-15', '2019-01-01'), ('2019-01-01', '2019-03-01')]
wk = lambda d: np.maximum(d.week_mean.values, .05); lv = lambda d: np.maximum(d.level.values, .05)
# ---- ridge on ratios, with one weather response per hour ----
def Z(d):
    b = wk(d); h = d.hour.values; O = np.eye(24)[h]; r = lambda c: (d[c].values / b)[:, None]
    A = [r('lag24'), r('lag48'), r('lag168'), r('week_same_hour'), r('month_same_hour'), r('yesterday_mean'), r('level')]
    c = d[['cool', 'cool_vs_wk', 'yday_vs', 'temp_vs_wk', 'day_cool']].values
    return np.hstack(A + [c, O, O * d.weekend.values[:, None], O * (c[:, [1]] / 50), O * (c[:, [3]] / 5), O * (r('week_same_hour') - 1), r('lag24') * (c[:, [2]] / 50)])
weight = lambda d: np.sqrt(wk(d) ** 2)
class R:
    def __init__(s, a): s.m = make_pipeline(StandardScaler(), Ridge(alpha=a))
    def fit(s, d): b = wk(d); y = np.clip(d.y.values / b, 0, 8); s.m.fit(Z(d), y, ridge__sample_weight=b ** 2); return s
    def predict(s, d): return np.maximum(s.m.predict(Z(d)), 0) * wk(d)
FM = ['temp', 'rh', 'cool', 'day_max', 'day_cool', 'cool_vs_wk', 'yday_vs', 'temp_vs_wk', 'hour', 'weekend', 'rl24', 'rl48', 'rl168', 'rwk', 'rmo', 'ryd', 'rlv']
def ratios(d):
    b = wk(d); return d.assign(rl24=d.lag24 / b, rl48=d.lag48 / b, rl168=d.lag168 / b, rwk=d.week_same_hour / b, rmo=d.month_same_hour / b, ryd=d.yesterday_mean / b, rlv=d.level / b)
class G:
    def __init__(s, n=300, leaves=31): s.m = lgb.LGBMRegressor(n_estimators=n, learning_rate=.03, num_leaves=leaves, min_child_samples=150, subsample=.8, subsample_freq=1, colsample_bytree=.7, reg_lambda=10, random_state=7, verbose=-1, n_jobs=2)
    def fit(s, d): s.m.fit(ratios(d)[FM], np.clip(d.y / wk(d), 0, 8), sample_weight=wk(d) ** 2); return s
    def predict(s, d): return np.maximum(s.m.predict(ratios(d)[FM]), 0) * wk(d)
# ---- bill model: one summer bill, one winter bill, the hour and the weather. No smart meter. Linear, so it carries into hotter days ----
per = H.set_index('time'); mo = per.index.month
wb = per[mo.isin([12, 1, 2])].groupby('house').kw.mean(); sb_ = per[mo.isin([6, 7, 8])].groupby('house').kw.mean()
X['win'] = X.house.map(wb); X['summ'] = X.house.map(sb_); X['ex'] = np.maximum(0, X.summ - X.win)
CN = float((W.cool[W.index.month.isin([6, 7, 8]) & (W.index.year == 2018)]).mean())
def ZB(d):
    O = np.eye(24)[d.hour.values]; w, e = d.win.values[:, None], d.ex.values[:, None]; we = d.weekend.values[:, None]
    c, dc_, yc = [(d[k].values / z)[:, None] for k, z in (('cool', CN), ('day_cool', CN * 24), ('yday_cool', CN * 24))]; cold = (np.maximum(0, 16 - d.day_mean.values) / 6)[:, None]
    return np.hstack([w * O, w * O * we, w * O * cold, e * O * c, e * O * dc_, e * O * yc, e * O * dc_ * we])
class B:
    def __init__(s, a): s.a = a
    def fit(s, d):
        A, y = ZB(d), d.y.values; sc = np.sqrt((A ** 2).mean(0)) + 1e-9; Q = A / sc; s.c = np.linalg.solve(Q.T @ Q + s.a * np.eye(Q.shape[1]), Q.T @ y) / sc; return s
    def predict(s, d): return np.maximum(ZB(d) @ s.c, .02 * d.win.values)
def street(d, p):
    s = d.assign(p=p).groupby(level=0)[['y', 'p']].sum(); c = d.groupby(level=0).y.count(); return s[c >= c.max() - 1]
def met(a, p): a = np.asarray(a); e = np.asarray(p) - a; return dict(mae=float(np.abs(e).mean()), rmse=float((e ** 2).mean() ** .5), r2=float(1 - (e ** 2).sum() / ((a - a.mean()) ** 2).sum()), bias=float(e.mean()))
X = X.dropna(subset=['win', 'summ']); fit, va, te = X[X.index < '2019-03-01'], X[(X.index >= '2019-03-01') & (X.index < '2019-04-01')], X[X.index >= '2019-04-01']; full = X[X.index < '2019-04-01']
def score(d, p): s = street(d, p); return met(d.y, p)['rmse'], met(s.y, s.p)['rmse']
print('March RMSE (home, street)'); best = {}
for nm, opts in {'ridge': [(a, lambda a=a: R(a)) for a in (30, 300, 3000, 30000)], 'trees': [(k, lambda k=k: G(*k)) for k in ((200, 15), (300, 31), (500, 31))], 'bill': [(k, lambda k=k: B(k)) for k in (10000, 50000, 200000, 1000000)]}.items():
    for k, mk in opts:
        p = mk().fit(fit).predict(va); a, b = score(va, p); v = a / .5 + b / 5; print(nm, k, round(a, 4), round(b, 3))
        if nm not in best or v < best[nm][0]: best[nm] = (v, k, mk, p)
bl = {w: score(va, w * best['ridge'][3] + (1 - w) * best['trees'][3]) for w in np.arange(0, 1.01, .1)}; w = min(bl, key=lambda k: bl[k][0] / .5 + bl[k][1] / 5); print('blend: ridge share', round(w, 1), bl[w])
mr, mg, mb = best['ridge'][2]().fit(full), best['trees'][2]().fit(full), best['bill'][2]().fit(full)
pr, pg, pb = mr.predict(te), mg.predict(te), mb.predict(te); pm = w * pr + (1 - w) * pg
# the rule the first version of the site used for a day's demand, for comparison
sh0 = np.array(old['shape']); ac0 = np.array(old['ac_use']); W['u'] = W.cool * ac0[W.index.hour]; UN = float(W.u[W.index.month.isin([6, 7, 8]) & (W.index.year == 2018)].mean())
rule = te.win.values * 24 * sh0[te.weekend.values, te.hour.values] + te.ex.values * te.cool.values * ac0[te.hour.values] / UN
def oof(mk):
    P = pd.Series(np.nan, index=range(len(full)))
    for a, b in [(a, b) for a, b in folds] + [('2019-03-01', '2019-04-01')]:
        q = (full.index >= a) & (full.index < b); P[np.where(q)[0]] = mk().fit(full[~q]).predict(full[q])
    return P.values
P = {'Same hour yesterday': te.lag24.values, 'Same hour last week': te.lag168.values, 'Ridge regression': pr, 'Boosted trees': pg, 'Blend': pm, 'Simple rule from two bills': rule, 'Bill model': pb}
M = {k: met(te.y, v) for k, v in P.items()}; ST = {k: street(te, v) for k, v in P.items()}; MS = {k: met(v.y, v.p) for k, v in ST.items()}
print('single home\n', pd.DataFrame(M).T.round(3)); print('street\n', pd.DataFrame(MS).T.round(3))
# ---- 80% bands from out-of-fold errors, then checked on the unseen months ----
def band(d, p):
    q = ~np.isnan(p); s = street(d[q], p[q]); f = lambda y, p, h: [[round(float(np.quantile(((y - p) / np.maximum(p, 1e-3))[h == k], z)), 3) for k in range(24)] for z in (.1, .9)]
    return f(d.y[q].values, p[q], d.hour[q].values), f(s.y.values, s.p.values, s.index.hour.values)
def cover(y, p, h, b): r = (y - p) / np.maximum(p, 1e-3); return float(np.mean((r >= np.array(b[0])[h]) & (r <= np.array(b[1])[h])))
om = w * oof(best['ridge'][2]) + (1 - w) * oof(best['trees'][2]); bm1, bmS = band(full, om); bb1, bbS = band(full, oof(best['bill'][2]))
s, sb = ST['Blend'], ST['Bill model']; cov = dict(meter_home=cover(te.y.values, pm, te.hour.values, bm1), meter_street=cover(s.y.values, s.p.values, s.index.hour.values, bmS), bill_home=cover(te.y.values, pb, te.hour.values, bb1), bill_street=cover(sb.y.values, sb.p.values, sb.index.hour.values, bbS)); print('band coverage', {k: round(v, 3) for k, v in cov.items()})
def daily(s): d = s.resample('D').sum(); n = s.y.resample('D').count() == 24; return float(np.abs(d.y - d.p)[n].sum() / d.y[n].sum())
print('daily energy error: blend', round(daily(s), 3), 'bill', round(daily(sb), 3))
mf = best['bill'][2]().fit(X); coef = mf.c.reshape(7, 24); ck = X.sample(40, random_state=1); cx = ck[['win', 'summ', 'hour', 'weekend', 'cool', 'day_cool', 'yday_cool', 'day_mean']].astype(float).round(4); cy = mf.predict(cx.assign(hour=cx.hour.astype(int), ex=np.maximum(0, cx.summ - cx.win)))
imp = lambda m, F: {k: round(float(v), 4) for k, v in (lambda q: (q / q.sum()).sort_values(ascending=False))(pd.Series(m.booster_.feature_importance('gain'), F)).items()}
cnt = te.groupby(level=0).y.count(); days = [d for d, c in s.y.resample('D').count().items() if c == 24]; L = lambda v, n=2: [[round(float(z), n) for z in v[str(d.date())]] for d in days]; nv = ST['Same hour yesterday'].p
old.update(dict(version=3, metrics=M, street=MS, blend=round(float(w), 1), coverage=cov, daily_energy_error=daily(s), daily_bill=daily(sb), band_coverage=cov['meter_home'], street_band_coverage=cov['meter_street'],
  band_home=bb1, band_street=bbS, band_meter_street=bmS, n_train=len(full), n_test=len(te), importance=imp(mg.m, FM), bill=dict(cool_norm=round(CN, 4), coef=[[round(float(v), 5) for v in r] for r in coef], check=dict(x=cx.values.tolist(), y=[round(float(v), 5) for v in cy])),
  replay=dict(start=str(s.index[0].date()), homes=int(cnt.max()), days=[str(d.date()) for d in days], actual=L(s.y), pred=L(s.p), bill=L(sb.p), naive=L(nv), temp=L(W.temp, 1))))
old.pop('trees', None); json.dump(old, open(out, 'w'), separators=(',', ':')); print('homes', len(houses), 'days', len(days), 'train', len(full), 'test', len(te))
