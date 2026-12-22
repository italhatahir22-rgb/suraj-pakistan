"""Turn PRECON minute readings (LUMS, 42 Lahore homes, Jun 2018 to May 2019) into hourly kW per home.
Usage: python precon_hourly.py <folder with HouseNN.csv> <out.csv>"""
import sys, glob, os, re, pandas as pd
src, out = sys.argv[1:3]; rows = []
for f in sorted(glob.glob(os.path.join(src, 'House*.csv')), key=lambda p: int(re.findall(r'\d+', os.path.basename(p))[0])):
    h = int(re.findall(r'\d+', os.path.basename(f))[0]); d = pd.read_csv(f)
    d.index = pd.to_datetime(d.Date_Time); ac = [c for c in d.columns if re.match(r'(?i)^(w_)?ac', c)]
    d['ac'] = d[ac].sum(axis=1) if ac else float('nan')
    g = d[['Usage_kW', 'ac']].resample('h'); m = g.mean(); n = d.Usage_kW.resample('h').count()
    m = m[n >= 40]; m['house'] = h; m['has_ac'] = int(bool(ac)); rows.append(m)
    print(h, len(m), 'ac cols:', ac, 'mean kW', round(m.Usage_kW.mean(), 3))
x = pd.concat(rows); x.index.name = 'time'; x.rename(columns={'Usage_kW': 'kw'}).round(4).to_csv(out)
