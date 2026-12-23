# Suraj Pakistan

A solar planner and smart-grid load manager for Pakistan. Group 1 project: Neighborhood Solar and Smart-Grid Load Manager.

## Run it

Double-click `index.html`. It opens in Chrome, Edge or Firefox. Nothing to install, no account, no cost.
The internet is needed only for tomorrow's live weather. Without it, the app uses the same date from 2025 and says so.

To get a free public link, put this folder in a GitHub repository and turn on GitHub Pages.

## How it meets the brief

| Brief | Where in the app | How |
|---|---|---|
| Household power data + Open-Meteo weather | Evidence | Demand models trained on PRECON (31 Lahore homes, LUMS, 2018-19) with Open-Meteo weather for the same hours |
| Predict 24-hour demand and solar | Tomorrow at home, Tomorrow on your street | Boosted trees (LightGBM) for sunlight; an hour-by-hour linear model from two electricity bills and the weather for demand. 80% ranges for both |
| Prescribe battery and appliance schedules | Tomorrow at home, Tomorrow on your street | Dynamic programming for batteries, window search for appliances, around peak rates, load shedding and the transformer limit |
| Simulate 10-year overload risk with EVs and heatwaves | 10-year outlook | Monte Carlo over real summers 2001-2025, plus midday backflow, a sensitivity chart and scenario comparison |
| Home, industry and country scale | Home, Business and buildings, Farm tube-well, National solar atlas | Hourly simulation of a full year, 126 districts, power company losses, solar tube-wells |

## Accuracy on unseen data

- Sunlight, all of 2025: R2 0.96 in 28 cities, 0.95 in six cities left out of training. This uses recorded weather, so live errors will be larger.
- Demand of a street of 30 homes, April and May 2019. Models fitted to March; every choice made on March only.
  - From two electricity bills and the weather (what the site runs): R2 0.58, daily total off by 14%.
  - With a smart meter (blend of ridge and boosted trees): R2 0.80. Plain ridge scored 0.81.
  - The rule the earlier version of the site used for its daily plans: R2 -0.35. It has been replaced.
- What the forecast is worth: over 60 real days, planning the street battery on the bill model captured 98% of the saving that perfect hindsight would give. An ordinary inverter captured 86%; copying yesterday's demand captured 97%. So knowing the hourly price matters more than a finer demand forecast.
- Yearly panel output: within about 2% of Global Solar Atlas on average in nine cities. Gilgit (18%) and Skardu (7%) read too high because mountain shade is not modelled.

## What is new in this version

- A living 3D street on the front page, driven by the real models: hour, year, heatwave, load shedding and the load manager.
- A nine-step tour for presenting (arrow keys work).
- Planners show the answer first, with short forms and tabs. On a phone the answer stays at the bottom of the screen.
- The daily plans now use the trained demand model, and heavy appliances are no longer counted on top of a bill that already includes them.
- "What a forecast is worth" test, and a hottest-June-day option on the street page.
- Version stamps, so updates show at once.

## Before you upload changes

Run `python stamp.py`. It puts a fresh version number on every file so browsers do not show old copies.

## Limits to mention when presenting

- The demand model learned from Lahore homes in 2018-19. Homes elsewhere, and today's homes with more inverter ACs, will differ.
- Districts use the nearest measured city's hourly weather, scaled to their own monthly sunlight and heat.
- Outage hours by power company and crop water needs are starting guesses. EV use, AC habits, tariff growth and the discount rate are assumptions.
- The national day and the solar S-curve are scenarios through a few published points, not trained forecasts.

## Files

- `index.html`, `app/`: the web app. `engine.js` holds all calculations; `pages-*.js` and `page-start.js` draw the pages; `stage.js`, `street-day.js` and `street3d.js` run the 3D street (source in `src3d/`), `story.js` is the tour, `hero.js` draws the national map.
- `models/`: Python training code. `data/`: trained models and packed city data.
- `tests/check.mjs`: accuracy checks, run with `node tests/check.mjs`.

## Train the models again (optional)

    pip install lightgbm scikit-learn pandas numpy scipy shapely
    cd models
    python precon_hourly.py <folder with PRECON HouseNN.csv> precon_hourly.csv
    python train_demand_pk.py precon_hourly.csv wx_lahore_2018.csv ../data/demand_model.json
    python train_demand_v3.py precon_hourly.csv wx_lahore_2018.csv ../data/demand_model.json     # after the line above
    node forecast_value.mjs
    python build_districts.py districts.geojson ../data/provinces.json ../data/cities.json ../data/districts.json
    python train_solar.py pakistan_weather_raw.json ../data/provinces.json ../data/solar_model.json ../data/cities.json ../data/grid.json
    python build_data.py

PRECON comes from opendata.com.pk (CC0). `wx_lahore_2018.csv` is Open-Meteo's hourly archive for Lahore, June 2018 to May 2019. `districts.geojson` is geoBoundaries' Pakistan ADM2 file. `pakistan_weather_raw.json` is the file saved in your Downloads folder. The first UCI model's script, `train_demand.py`, is kept for comparison.
