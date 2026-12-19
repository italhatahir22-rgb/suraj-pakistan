# Suraj Pakistan

A solar planner and smart-grid load manager for Pakistan. Group 1 project: Neighborhood Solar and Smart-Grid Load Manager.

## Run it

Double-click `index.html`. It opens in Chrome, Edge or Firefox. Nothing to install, no account, no cost.
The internet is needed only for tomorrow's live weather. Without it, the app uses the same date from 2025 and says so.

To get a free public link, put this folder in a GitHub repository and turn on GitHub Pages.

## How it meets the brief

| Brief | Where in the app | How |
|---|---|---|
| UCI household power + Open-Meteo | Methodology | Both used for training. NASA POWER adds 25 years of heat and sunlight |
| Predict 24-hour demand and solar | 24-hour forecast | Two gradient boosted tree models (LightGBM) |
| Prescribe battery and appliance schedules | 24-hour forecast | Dynamic programming for the battery, search over time windows for appliances |
| Simulate 10-year overload risk with EVs and heatwaves | 10-year outlook | Monte Carlo, drawing real summers from 2001 to 2025 |
| Home, industry and country scale | Home, Business and industry, National solar atlas | Hourly simulation of a full year for every size, then 25-year finance |

## Accuracy on unseen data

- Sunlight, all of 2025: R2 0.96 in 28 cities, 0.95 in six cities left out of training. This uses recorded weather, so live errors will be larger.
- Household demand, January to November 2010: average error 0.43 kW, 22% better than repeating yesterday. R2 is 0.41, because a single home is hard to predict.
- Yearly panel output: within about 2% of Global Solar Atlas on average in nine cities. Gilgit (18%) and Skardu (7%) read too high because mountain shade is not modelled.

## Limits to mention when presenting

- The UCI home is in France and has no AC. The app uses its daily rhythm only, then adds cooling from local temperature, humidity and the user's bill.
- EV use, AC habits, tariff growth and the discount rate are assumptions. The main prices can be edited on the Methodology page.
- The national day and the solar S-curve are scenarios through a few published points, not trained forecasts.

## Files

- `index.html`, `app/`: the web app. `engine.js` holds all calculations; `pages-*.js` and `page-start.js` draw the pages; `hero.js` draws the 3D map.
- `models/`: Python training code. `data/`: trained models and packed city data.
- `tests/check.mjs`: accuracy checks, run with `node tests/check.mjs`.

## Train the models again (optional)

    pip install lightgbm scikit-learn pandas numpy scipy shapely
    cd models
    python train_demand.py household_power_consumption.txt pakistan_weather_raw.json ../data/demand_model.json
    python train_solar.py pakistan_weather_raw.json ../data/provinces.json ../data/solar_model.json ../data/cities.json ../data/grid.json
    python build_data.py

`household_power_consumption.txt` comes from the UCI page linked in the app. `pakistan_weather_raw.json` is the file saved in your Downloads folder.
