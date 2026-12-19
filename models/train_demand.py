"""24-hour-ahead household demand model. UCI household power + Open-Meteo weather for the same site."""
import json, sys, numpy as np, pandas as pd, lightgbm as lgb
from sklearn.linear_model import RidgeCV
from sklearn.preprocessing import StandardScaler, OneHotEncoder
from sklearn.pipeline import make_pipeline
from sklearn.compose import ColumnTransformer
uci, weather, out = sys.argv[1:4]
d = pd.read_csv(uci, sep=';', na_values='?', usecols=['Date','Time','Global_active_power'], low_memory=False)
d.index = pd.to_datetime(d.Date + ' ' + d.Time, format='%d/%m/%Y %H:%M:%S')
y = d.Global_active_power.resample('h').mean()
y[d.Global_active_power.resample('h').count() < 30] = np.nan
y = y.interpolate(limit=3)
w = json.load(open(weather))['paris']
W = pd.DataFrame({k: w[k] for k in ['temperature_2m','shortwave_radiation','cloud_cover']}, index=pd.to_datetime(w['time'])).astype(float)
W = W[~W.index.duplicated()]
X = pd.DataFrame(index=y.index); X['y'] = y; X = X.join(W)
X['lag24'], X['lag48'], X['lag168'] = y.shift(24), y.shift(48), y.shift(168)
X['week_same_hour'] = sum(y.shift(24*k) for k in range(1, 8)) / 7
day = y.resample('D').mean()
X['yesterday_mean'] = day.shift(1).reindex(X.index.normalize()).values          # known at midnight, when the forecast is issued
X['week_mean'] = day.rolling(7, min_periods=5).mean().shift(1).reindex(X.index.normalize()).values
X['hour'], X['dow'], X['weekend'] = X.index.hour, X.index.dayofweek, (X.index.dayofweek >= 5).astype(int)
X['season_sin'], X['season_cos'] = np.sin(2*np.pi*X.index.dayofyear/365), np.cos(2*np.pi*X.index.dayofyear/365)
X = X.dropna(); F = [c for c in X.columns if c != 'y']
tr, va, te = X[:'2009-09-30'], X['2009-10-01':'2009-12-31'], X['2010-01-01':]
m = lgb.LGBMRegressor(n_estimators=1500, learning_rate=0.03, num_leaves=24, min_child_samples=60, subsample=.8, subsample_freq=1,
                      colsample_bytree=.8, reg_lambda=5, random_state=7, verbose=-1, n_jobs=2)
m.fit(tr[F], tr.y, eval_set=[(va[F], va.y)], callbacks=[lgb.early_stopping(60, verbose=False)])
num = [c for c in F if c not in ('hour','dow')]
r = make_pipeline(ColumnTransformer([('n', StandardScaler(), num), ('c', OneHotEncoder(handle_unknown='ignore'), ['hour','dow'])]), RidgeCV(np.logspace(-2, 4, 13)))
full = X[:'2009-12-31']; r.fit(full[F], full.y)
P = {'Same hour yesterday': te.lag24, 'Same hour last week': te.lag168, 'Ridge regression': r.predict(te[F]), 'Gradient boosting': np.maximum(m.predict(te[F]), 0)}
def met(a, p): e = np.asarray(p) - np.asarray(a); return dict(mae=float(np.abs(e).mean()), rmse=float((e**2).mean()**.5), r2=float(1 - (e**2).sum()/((a-a.mean())**2).sum()), bias=float(e.mean()))
M = {k: met(te.y, v) for k, v in P.items()}
g = P['Gradient boosting']; day_a = te.y.resample('D').sum(); day_p = pd.Series(g, te.index).resample('D').sum(); ok = te.y.resample('D').count() == 24
daily = float((np.abs(day_a-day_p)[ok]).sum() / day_a[ok].sum())
err = te.y - g; q = [err.groupby(te.index.hour).quantile(a).round(3).tolist() for a in (.1, .9)]
# what share of 2010 hours fall inside a 10-90 band learned on 2009 Q4 only
ev = va.y - m.predict(va[F]); lo, hi = ev.groupby(va.index.hour).quantile(.1), ev.groupby(va.index.hour).quantile(.9)
h = te.index.hour; cover = float(((err >= lo.reindex(h).values) & (err <= hi.reindex(h).values)).mean())
# load shape for mild months only (little heating, no cooling): what the app uses as the non-cooling household shape
mild = X[X.index.month.isin([4,5,6,9,10])]; pm = pd.Series(m.predict(mild[F]), mild.index)
shape = [(pm[mild.weekend == k].groupby(mild.index.hour[mild.weekend == k]).mean()) for k in (0, 1)]
avg = (shape[0].sum()*5 + shape[1].sum()*2)/7
imp = pd.Series(m.booster_.feature_importance('gain'), F); imp = (imp/imp.sum()).sort_values(ascending=False)
days = [x for x, c in te.y.resample('D').count().items() if c == 24]
json.dump(dict(metrics=M, daily_energy_error=daily, band_coverage=cover, n_train=len(tr), n_test=len(te), trees=int(m.best_iteration_),
     shape=[[round(float(v/avg), 5) for v in s] for s in shape], importance={k: round(float(v), 4) for k, v in imp.items()},
     replay=dict(start=str(te.index[0].date()), days=[str(x.date()) for x in days],
       actual=[[round(float(v),2) for v in te.y[str(x.date())]] for x in days],
       pred=[[round(float(v),2) for v in pd.Series(g, te.index)[str(x.date())]] for x in days],
       naive=[[round(float(v),2) for v in te.lag24[str(x.date())]] for x in days])), open(out, 'w'), separators=(',', ':'))
print(pd.DataFrame(M).T.round(3)); print('daily energy error', round(daily,3), 'band cover', round(cover,3), 'trees', m.best_iteration_, len(tr), len(te)); print(imp.round(3).to_dict()); print([[round(float(v/avg*24),2) for v in s] for s in shape])
