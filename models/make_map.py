"""Province outlines for the map (Natural Earth 1:10m, public domain)."""
import json, sys
from shapely.geometry import shape, mapping
from shapely.ops import unary_union
src, out = sys.argv[1], sys.argv[2]
d = json.load(open(src))
NAME = {'Northern Areas':'Gilgit-Baltistan','K.P.':'Khyber Pakhtunkhwa','F.A.T.A.':'Khyber Pakhtunkhwa',
        'Baluchistan':'Balochistan','Punjab':'Punjab','Sind':'Sindh','Azad Kashmir':'Azad Kashmir','F.C.T.':'Islamabad'}
g = {}
for f in d['features']:
    p = f['properties']
    if p['adm0_a3'] == 'PAK': g.setdefault(NAME[p['name']], []).append(shape(f['geometry']).buffer(0))
res = {}
for k, v in g.items():
    u = unary_union([x.buffer(0.004) for x in v]).simplify(0.025 if k!='Islamabad' else 0.01)
    polys = [u] if u.geom_type == 'Polygon' else list(u.geoms)
    res[k] = [[[round(x,3), round(y,3)] for x, y in p.exterior.coords] for p in polys if p.area > 0.004]
# Line of Control: the edge of Azad Kashmir and Gilgit-Baltistan that does not touch another drawn province or China
from shapely.geometry import box
U = {k: unary_union([x.buffer(0.004) for x in v]) for k, v in g.items()}
oth = lambda k: unary_union([v for n, v in U.items() if n != k]).buffer(0.05)
loc = unary_union([U['Azad Kashmir'].boundary.difference(oth('Azad Kashmir')), U['Gilgit-Baltistan'].boundary.difference(oth('Gilgit-Baltistan')).intersection(box(73.8, 34, 77.05, 35.35))]).simplify(0.02)
json.dump([[[round(x,3), round(y,3)] for x, y in l.coords] for l in (loc.geoms if hasattr(loc,'geoms') else [loc]) if l.length > .1], open(out.replace('provinces','loc'), 'w'))
json.dump(res, open(out, 'w'), separators=(',', ':'))
print({k:(len(v), sum(map(len,v))) for k, v in res.items()})
