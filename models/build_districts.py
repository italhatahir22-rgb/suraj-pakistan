"""District centres (geoBoundaries ADM2, 126 districts), their province, power company and nearest weather city.
Power company losses: Power Division figures for FY2025-26 as reported by The News, 22 Aug 2026."""
import json, sys
from shapely.geometry import shape, Point
gj, prov_json, cities_json, out = sys.argv[1:5]
P = {n: [shape({'type': 'Polygon', 'coordinates': [r]}) for r in rings] for n, rings in json.load(open(prov_json)).items()}
C = json.load(open(cities_json))['cities']
D = {'LESCO': 'Lahore Kasur Okara Sheikhpura', 'GEPCO': 'Gujranwala Sialkot Gujrat Narowal|Mandi Bahauddin|Hafizabad', 'FESCO': 'Faisalabad Jhang|Toba Tek Singh|Sargodha Khushab Mianwali Bhakkar',
     'IESCO': 'Islamabad Capital Territory|Rawalpindi Attock Jhelum Chakwal', 'MEPCO': 'Multan Khanewal Lodhran Vihari Sahiwal Pakpattan Bahawalpur Bahawalnagar|Rahim Yar Khan|Dera Ghazi Khan|Rajanpur Muzaffargarh Layyah',
     'HAZECO': 'Abbottabad Haripur Mansehra Battagram Kohistan', 'TESCO': 'Bajaur Mohmand Khyber Orakzai Kurram|North Waziristan|South Waziristan',
     'HESCO': 'Hyderabad Jamshoro Matiari|Tando Allahyar|Tando Muhammad Khan|Badin Thatta Sanghar Mirpurkhas Umerkot Tharparkar Nawabshah',
     'SEPCO': 'Sukkur Khairpur Ghotki Larkana Kashmore Shikarpur Jacobabad|Qambar Shahdadkot|Dadu|Naushehro Feroze', 'K-Electric': 'Karachi'}
by = {}
for k, v in D.items():
    for part in v.split('|'):
        for n in ([part] if ' ' in part and part in ('Islamabad Capital Territory', 'Toba Tek Singh', 'Mandi Bahauddin', 'Rahim Yar Khan', 'Dera Ghazi Khan', 'Tando Allahyar', 'Tando Muhammad Khan', 'Qambar Shahdadkot', 'Naushehro Feroze', 'North Waziristan', 'South Waziristan') else part.split()):
            by[n] = k
rows = []
for f in json.load(open(gj))['features']:
    n = f['properties']['shapeName']; g = shape(f['geometry']); p = g.representative_point() if not g.centroid.within(g) else g.centroid
    pv = next((k for k, ps in P.items() if any(q.contains(p) for q in ps)), None)
    if pv is None: pv = min(P, key=lambda k: min(q.distance(p) for q in P[k]))
    if n in ('Jafarabad', 'Nasirabad', 'Jhal Magsi', 'Kachhi', 'Dera Bugti', 'Sibi', 'Kohlu', 'Lasbela', 'Barkhan', 'Musakhel'): pv = 'Balochistan'
    disco = by.get(n) or {'Khyber Pakhtunkhwa': 'PESCO', 'Balochistan': 'QESCO', 'Azad Kashmir': 'AJK', 'Gilgit-Baltistan': 'GB', 'Punjab': 'MEPCO', 'Sindh': 'HESCO', 'Islamabad': 'IESCO'}[pv]
    city = min(C, key=lambda c: (C[c]['lat'] - p.y) ** 2 + ((C[c]['lon'] - p.x) * .87) ** 2)
    nm = {'Islamabad Capital Territory': 'Islamabad district', 'Sheikhpura': 'Sheikhupura', 'Nawabshah': 'Shaheed Benazirabad (Nawabshah)', 'Azad Kashmir': 'Azad Kashmir (other)'}.get(n, n)
    rows.append([nm, round(p.y, 3), round(p.x, 3), pv, disco, city])
rows.sort(); json.dump(rows, open(out, 'w'), separators=(',', ':'))
from collections import Counter; print(len(rows), Counter(r[4] for r in rows)); print([r for r in rows if r[4] in ('MEPCO', 'HESCO') and r[0] not in by][:10])
