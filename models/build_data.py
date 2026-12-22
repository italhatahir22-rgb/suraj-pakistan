"""Join the trained models and data into two script files the page can load without a server."""
import json
d = lambda n: json.load(open('../data/' + n + '.json'))
dem, sol, grid, uci = d('demand_model'), d('solar_model'), d('grid'), d('demand_uci')
uci = {k: uci[k] for k in ('metrics', 'daily_energy_error', 'band_coverage', 'n_train', 'n_test', 'importance')}
w = lambda o: json.dumps(o, separators=(',', ':'), ensure_ascii=False)
open('../app/data-core.js', 'w').write('window.CORE=' + w(dict(provinces=d('provinces'), loc=d('loc'), grid=grid, demand=dem, demand_uci=uci, solar=sol, districts=d('districts'))) + ';\n')
open('../app/data-cities.js', 'w').write('window.CITIES=' + w(d('cities')).replace('yield_', 'yield25') + ';\n')
