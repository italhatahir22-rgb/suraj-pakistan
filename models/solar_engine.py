"""PV physics used by the training scripts. app/engine.js holds the same equations
for the browser; tests/parity.mjs checks that both give the same answer."""
import numpy as np
PERF = dict(gamma=0.0030, noct=45.0, soiling=0.05, wiring=0.04, other=0.045, inverter=0.97, albedo=0.20)

def sun(lat, lon, n_hours, tz=5.0, doy0=1, start_hour=0):
    """Sun position at the middle of each hourly averaging window (value at hour h covers h-1..h)."""
    t = np.arange(n_hours) + start_hour - 0.5
    doy = doy0 + np.floor(t / 24); hr = t % 24
    B = 2 * np.pi * (doy - 81) / 364
    eot = 9.87 * np.sin(2 * B) - 7.53 * np.cos(B) - 1.5 * np.sin(B)
    ha = np.radians(15 * (hr + (4 * (lon - 15 * tz) + eot) / 60 - 12))
    dec = np.radians(23.45 * np.sin(2 * np.pi * (284 + doy) / 365)); la = np.radians(lat)
    cz = np.sin(la) * np.sin(dec) + np.cos(la) * np.cos(dec) * np.cos(ha)
    return cz, ha, dec, doy

def clearsky(cz, elev=0.0):
    """Haurwitz clear-sky GHI with a small altitude gain."""
    c = np.maximum(cz, 1e-3)
    return np.where(cz > 0.0, 1098 * c * np.exp(-0.057 / c) * (1 + 0.00004 * elev), 0.0)

def cos_aoi(lat, cz, ha, dec, tilt, az):
    """az: 180 = facing south, 90 = east, 270 = west."""
    la, b, g = np.radians(lat), np.radians(tilt), np.radians(az - 180)
    return (np.sin(dec)*np.sin(la)*np.cos(b) - np.sin(dec)*np.cos(la)*np.sin(b)*np.cos(g)
            + np.cos(dec)*np.cos(la)*np.cos(b)*np.cos(ha) + np.cos(dec)*np.sin(la)*np.sin(b)*np.cos(g)*np.cos(ha)
            + np.cos(dec)*np.sin(b)*np.sin(g)*np.sin(ha))

def pv_per_kwp(lat, lon, ghi, dni, temp, tilt, az=180, p=PERF, **kw):
    """Hourly AC output of 1 kWp."""
    cz, ha, dec, _ = sun(lat, lon, len(ghi), **kw)
    beamh = np.minimum(dni * np.maximum(cz, 0), ghi); dhi = ghi - beamh
    ai = np.maximum(cos_aoi(lat, cz, ha, dec, tilt, az), 0); b = np.radians(tilt)
    poa = np.where(cz > 0.02, dni * ai, 0) + dhi * (1 + np.cos(b)) / 2 + ghi * p['albedo'] * (1 - np.cos(b)) / 2
    tc = temp + poa * (p['noct'] - 20) / 800
    dc = poa / 1000 * (1 - p['gamma'] * (tc - 25)) * (1 - p['soiling']) * (1 - p['wiring']) * (1 - p['other'])   # other: reflection and downtime, set against Global Solar Atlas
    return np.clip(dc * p['inverter'], 0, 1.0)
