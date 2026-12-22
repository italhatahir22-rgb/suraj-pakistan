"""Next-day household demand model trained on PRECON: 31 homes in Lahore, Jun 2018 to May 2019 (LUMS, CC0),
with Open-Meteo weather for Lahore. Tested on Mar to May 2019, which the model never saw, for single homes
and for the street made of all homes added together.
Usage: python train_demand_pk.py hourly.csv wx_lahore_2018.csv ../data/demand_model.json"""
import json, sys, numpy as np, pandas as pd, lightgbm as lgb
from sklearn.linear_model import RidgeCV
from sklearn.preprocessing import StandardScaler, OneHotEncoder
from sklearn.pipeline import make_pipeline
from sklearn.compose import ColumnTransformer
hourly, wxf, out = sys.argv[1:4]
H = pd.read_csv(hourly, parse_dates=['time']); W = pd.read_csv(wxf, parse_dates=['time']).set_index('time')
H = H[(H.time >= '2018-06-01') & (H.time < '2019-06-01')]
cool = lambda t, rh: np.where(t > 25, np.maximum(0, t - 25 + .08 * (rh - 40)), 0)
W['cool'] = cool(W.temp, W.rh); dmax = W.temp.resample('D').max(); W['day_max'] = dmax.reindex(W.index.normalize()).values
W['day_cool'] = W.cool.resample('D').sum().reindex(W.index.normalize()).values
def feats(y):
    X = pd.DataFrame(index=y.index); X['y'] = y; X = X.join(W[['temp', 'rh', 'cool', 'day_max', 'day_cool']])
    X['lag24'], X['lag168'] = y.shift(24), y.shift(168); X['week_same_hour'] = sum(y.shift(24 * k) for k in range(1, 8)) / 7
    day = y.resample('D').mean(); X['yesterday_mean'] = day.shift(1).reindex(X.index.normalize()).values
    X['week_mean'] = day.rolling(7, min_periods=5).mean().shift(1).reindex(X.index.normalize()).values
    yc = W.day_cool.resample('D').first().shift(1); X['yesterday_cool'] = yc.reindex(X.index.normalize()).values
    wc = W.day_cool.resample('D').first(); X['cool_vs_week'] = (wc - wc.rolling(7, min_periods=5).mean().shift(1)).reindex(X.index.normalize()).values
    X['hour'], X['dow'], X['weekend'] = X.index.hour, X.index.dayofweek, (X.index.dayofweek >= 5).astype(int)
    X['season_sin'], X['season_cos'] = np.sin(2 * np.pi * X.index.dayofyear / 365), np.cos(2 * np.pi * X.index.dayofyear / 365)
    return X
houses = sorted(H.house.unique()); per = {h: feats(H[H.house == h].set_index('time').kw.asfreq('h')) for h in houses}
X = pd.concat([per[h].assign(house=h) for h in houses]).dropna(); F = [c for c in X.columns if c not in ('y', 'house')]
tr, va, te = X[X.index < '2019-02-01'], X[(X.index >= '2019-02-01') & (X.index < '2019-03-01')], X[X.index >= '2019-03-01']
m = lgb.LGBMRegressor(n_estimators=2000, learning_rate=.03, num_leaves=31, min_child_samples=80, subsample=.8, subsample_freq=1,
                      colsample_bytree=.8, reg_lambda=5, random_state=7, verbose=-1, n_jobs=2)
base = lambda d: np.maximum(d.week_mean.values, .05)
m.fit(tr[F], tr.y / base(tr), eval_set=[(va[F], va.y / base(va))], callbacks=[lgb.early_stopping(80, verbose=False)])
pred = lambda d: np.maximum(m.predict(d[F]), 0) * base(d)
num = [c for c in F if c not in ('hour', 'dow')]
r = make_pipeline(ColumnTransformer([('n', StandardScaler(), num), ('c', OneHotEncoder(handle_unknown='ignore'), ['hour', 'dow'])]), RidgeCV(np.logspace(-2, 4, 13)))
r.fit(X[X.index < '2019-03-01'][F], X[X.index < '2019-03-01'].y)
def met(a, p): a = np.asarray(a); e = np.asarray(p) - a; return dict(mae=float(np.abs(e).mean()), rmse=float((e ** 2).mean() ** .5), r2=float(1 - (e ** 2).sum() / ((a - a.mean()) ** 2).sum()), bias=float(e.mean()))
g = pred(te)
P = {'Same hour yesterday': te.lag24, 'Same hour last week': te.lag168, 'Ridge regression': r.predict(te[F]), 'Gradient boosting': g}
M = {k: met(te.y, v) for k, v in P.items()}
# the street: all homes added up, hour by hour
st = te.assign(p=g, n=te.lag24, w=te.lag168, rr=P['Ridge regression']).groupby(level=0)[['y', 'p', 'n', 'w', 'rr']].sum()
cnt = te.groupby(level=0).y.count(); st = st[cnt == cnt.max()]
MS = {'Same hour yesterday': met(st.y, st.n), 'Same hour last week': met(st.y, st.w), 'Ridge regression': met(st.y, st.rr), 'Gradient boosting': met(st.y, st.p)}
da, dp = st.y.resample('D').sum(), st.p.resample('D').sum(); ok = st.y.resample('D').count() == 24; daily = float((np.abs(da - dp)[ok]).sum() / da[ok].sum())
# 80% bands as a share of the forecast, by hour, learned on February only and checked on Mar to May
gv = pred(va); sv = va.assign(p=gv).groupby(level=0)[['y', 'p']].sum()
def band(y, p, idx):
    rel = (np.asarray(y) - np.asarray(p)) / np.maximum(np.asarray(p), 1e-3); s = pd.Series(rel, idx)
    return s.groupby(idx.hour).quantile(.1), s.groupby(idx.hour).quantile(.9)
# bands from out-of-fold errors: refit with two months held out at a time, across Jun to Feb, so every season counts
fit_until = X[X.index < '2019-03-01']; oof = pd.Series(np.nan, index=range(len(fit_until))); mon = fit_until.index.month.values
for grp in ([6, 7], [8, 9], [10, 11], [12, 1, 2]):
    hold = np.isin(mon, grp); k = lgb.LGBMRegressor(n_estimators=int(m.best_iteration_), learning_rate=.03, num_leaves=31, min_child_samples=80, subsample=.8, subsample_freq=1, colsample_bytree=.8, reg_lambda=5, random_state=7, verbose=-1, n_jobs=2)
    a = fit_until[~hold]; k.fit(a[F], a.y / base(a)); b = fit_until[hold]; oof[np.where(hold)[0]] = np.maximum(k.predict(b[F]), 0) * base(b)
oo = fit_until.assign(p=oof.values); so = oo.groupby(level=0)[['y', 'p']].sum(); c2 = oo.groupby(level=0).y.count(); so = so[c2 >= c2.max() - 1]
lo1, hi1 = band(oo.y, oo.p, oo.index); loS, hiS = band(so.y, so.p, so.index)
def cover(y, p, idx, lo, hi): rel = (np.asarray(y) - np.asarray(p)) / np.maximum(np.asarray(p), 1e-3); h = idx.hour; return float(((rel >= lo.reindex(h).values) & (rel <= hi.reindex(h).values)).mean())
cov1, covS = cover(te.y, g, te.index, lo1, hi1), cover(st.y, st.p, st.index, loS, hiS)
# Pakistani shapes for the planner: everyday use on mild days (no cooling), and when AC runs during the day
mild = X[(X.cool == 0) & (X.index.month.isin([11, 12, 1, 2, 3, 10]))]
shape = []
for k in (0, 1):
    s = mild[mild.weekend == k].groupby(mild[mild.weekend == k].index.hour).y.mean(); shape.append(s)
avg = (shape[0].sum() * 5 + shape[1].sum() * 2) / 7
ac = H.dropna(subset=['ac']).set_index('time').join(W[['cool']]); ac = ac[ac.index.month.isin([6, 7, 8, 9])]
u = ac.groupby(ac.index.hour).apply(lambda d: d.ac.sum() / max(d.cool.sum(), 1e-6)); ac_use = (u / u.max()).round(3).tolist()
imp = pd.Series(m.booster_.feature_importance('gain'), F); imp = (imp / imp.sum()).sort_values(ascending=False)
days = [x for x, c in st.y.resample('D').count().items() if c == 24]
sp = pd.Series(st.p.values, st.index); sn = pd.Series(st.n.values, st.index)
json.dump(dict(source='PRECON', homes=len(houses), metrics=M, street=MS, daily_energy_error=daily, band_coverage=cov1, street_band_coverage=covS,
     band_home=[[round(float(v), 3) for v in lo1], [round(float(v), 3) for v in hi1]], band_street=[[round(float(v), 3) for v in loS], [round(float(v), 3) for v in hiS]],
     n_train=len(tr), n_test=len(te), trees=int(m.best_iteration_), shape=[[round(float(v / avg), 5) for v in s] for s in shape], ac_use=ac_use,
     importance={k: round(float(v), 4) for k, v in imp.items()},
     replay=dict(start=str(st.index[0].date()), homes=int(cnt.max()), days=[str(x.date()) for x in days],
       actual=[[round(float(v), 2) for v in st.y[str(x.date())]] for x in days], pred=[[round(float(v), 2) for v in sp[str(x.date())]] for x in days],
       naive=[[round(float(v), 2) for v in sn[str(x.date())]] for x in days],
       temp=[[round(float(v), 1) for v in W.temp[str(x.date())]] for x in days])), open(out, 'w'), separators=(',', ':'))
print('homes', len(houses), 'train', len(tr), 'test', len(te), 'trees', m.best_iteration_)
print('single home\n', pd.DataFrame(M).T.round(3)); print('street of', cnt.max(), 'homes\n', pd.DataFrame(MS).T.round(3))
print('daily street energy error', round(daily, 3), 'cover home', round(cov1, 3), 'street', round(covS, 3)); print(imp.round(3).head(8).to_dict())
print('shape wd', [round(float(v / avg * 24), 2) for v in shape[0]]); print('ac_use', ac_use)
