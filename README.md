# Suraj Pakistan

A solar planner and smart-grid load manager for Pakistan. Group 1 project: Neighborhood Solar and Smart-Grid Load Manager.

## Run it

Double-click `index.html`. It opens in Chrome, Edge or Firefox. Nothing to install, no account, no cost.
The internet is needed only for tomorrow's live weather. Without it, the app uses the same date from 2025 and says so.

To get a free public link, put this folder in a GitHub repository and turn on GitHub Pages.

## How it meets the brief

| Brief | Where in the app | How |
|---|---|---|
| Household power data + Open-Meteo weather | Methodology | Demand model trained on PRECON (31 Lahore homes, LUMS, 2018-19) with Open-Meteo weather for the same hours. The first UCI model is kept for comparison |
| Predict 24-hour demand and solar | Tomorrow at home, Tomorrow on your street | Two gradient boosted tree models (LightGBM), with 80% ranges for both |
| Prescribe battery and appliance schedules | Tomorrow at home, Tomorrow on your street | Dynamic programming for batteries, window search for appliances, around peak rates, load shedding and the transformer limit |
| Simulate 10-year overload risk with EVs and heatwaves | 10-year outlook | Monte Carlo over real summers 2001-2025, plus midday backflow, a sensitivity chart and scenario comparison |
| Home, industry and country scale | Home, Business and buildings, Farm tube-well, National solar atlas | Hourly simulation of a full year, 126 districts, power company losses, solar tube-wells |

## Accuracy on unseen data

- Sunlight, all of 2025: R2 0.96 in 28 cities, 0.95 in six cities left out of training. This uses recorded weather, so live errors will be larger.
- Household demand, March to May 2019 (never seen in training): one home R2 0.63 (the old UCI model managed 0.41); a street of 30 homes R2 0.87, daily total off by 8%. The 80% bands held 86% of hours for one home and 83% for the street.
- Yearly panel output: within about 2% of Global Solar Atlas on average in nine cities. Gilgit (18%) and Skardu (7%) read too high because mountain shade is not modelled.

## What is new in this version

- Daylight design: warm cream pages, deep teal and sun amber. Each tool opens with its own picture.
- Demand model retrained on Pakistani homes, with the measured daily rhythm and AC habits used by every planner.
- Home: every month's bill, net billing / no export / off-grid, signing date (Rs 25.32 before 9 Feb 2026, Rs 8.13 after), animated power-flow picture.
- Business: schools, hospitals, mosques, offices, telecom towers, housing societies.
- Farm tube-well planner with crop water needs and a groundwater warning.
- Tomorrow on your street: homes, shops, mosques, schools, tube-wells and chargers on one transformer; load shedding; coordinated EV charging; backflow warning; hourly price strip; a back-test of the sunlight model.
- Tomorrow at home: one-screen plan.
- Atlas: 126 districts, power companies, line losses, load shedding, sunlight hour by hour.
- Any place by coordinates (needs internet), share links, printable report, English and Urdu.

## Limits to mention when presenting

- The demand model learned from Lahore homes in 2018-19. Homes elsewhere, and today's homes with more inverter ACs, will differ.
- Districts use the nearest measured city's hourly weather, scaled to their own monthly sunlight and heat.
- Outage hours by power company and crop water needs are starting guesses. EV use, AC habits, tariff growth and the discount rate are assumptions.
- The national day and the solar S-curve are scenarios through a few published points, not trained forecasts.

## Files

- `index.html`, `app/`: the web app. `engine.js` holds all calculations; `pages-*.js` and `page-start.js` draw the pages; `hero.js` draws the 3D map.
- `models/`: Python training code. `data/`: trained models and packed city data.
- `tests/check.mjs`: accuracy checks, run with `node tests/check.mjs`.

## Train the models again (optional)

    pip install lightgbm scikit-learn pandas numpy scipy shapely
    cd models
    python precon_hourly.py <folder with PRECON HouseNN.csv> precon_hourly.csv
    python train_demand_pk.py precon_hourly.csv wx_lahore_2018.csv ../data/demand_model.json
    python build_districts.py districts.geojson ../data/provinces.json ../data/cities.json ../data/districts.json
    python train_solar.py pakistan_weather_raw.json ../data/provinces.json ../data/solar_model.json ../data/cities.json ../data/grid.json
    python build_data.py

PRECON comes from opendata.com.pk (CC0). `wx_lahore_2018.csv` is Open-Meteo's hourly archive for Lahore, June 2018 to May 2019. `districts.geojson` is geoBoundaries' Pakistan ADM2 file. `pakistan_weather_raw.json` is the file saved in your Downloads folder. The first UCI model's script, `train_demand.py`, is kept for comparison.
