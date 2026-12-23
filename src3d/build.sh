#!/bin/sh
# needs: npm i three@0.170.0 esbuild   (run from the project folder)
npx esbuild src3d/street3d.js --bundle --minify --format=iife --global-name=Street3D --outfile=app/street3d.js
