"""Join the trained models and data into two script files the page can load without a server."""
import json
d = lambda n: json.load(open('../data/' + n + '.json'))
dem, sol, grid, uci = d('demand_model'), d('solar_model'), d('grid'), d('demand_uci')
uci = {k: uci[k] for k in ('metrics', 'daily_energy_error', 'band_coverage', 'n_train', 'n_test', 'importance')}
w = lambda o: json.dumps(o, separators=(',', ':'), ensure_ascii=False)
open('../app/data-core.js', 'w').write('window.CORE=' + w(dict(provinces=d('provinces'), loc=d('loc'), grid=grid, demand=dem, demand_uci=uci, solar=sol, districts=d('districts'), value=d('forecast_value'))) + ';\n')
# the page opens with Lahore's weather and every city's summary; the other cities' hourly weather arrives in the background
C = d('cities'); BIG = ('g', 'd', 't', 'c', 'r', 'heat'); light = {n: {('yield25' if k == 'yield_' else k): v for k, v in c.items() if k not in BIG or n == 'Lahore'} for n, c in C['cities'].items()}
open('../app/data-lahore.js', 'w').write('window.CITIES=' + w(dict(cities=light)) + ';\n')
open('../app/data-cities.js', 'w').write('window.CITYWX=' + w({n: {k: c[k] for k in BIG} for n, c in C['cities'].items() if n != 'Lahore'}) + ';\n')
