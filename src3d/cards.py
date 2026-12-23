"""Render the four start-page models to app/img/*.webp. Needs playwright, pillow and app/cards built with esbuild (see build.sh)."""
import asyncio, base64, io, json, sys
from PIL import Image
from playwright.async_api import async_playwright
js, root = open(sys.argv[1]).read(), sys.argv[2]; tiles = json.load(open(root + '/data/grid.json'))['tiles']
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']); g = await b.new_page(); await g.add_script_tag(content=js)
        for k in ('home', 'mill', 'farm', 'nation'):
            u = await g.evaluate('([k,t])=>Cards.card(k,560,440,t)', [k, tiles]); im = Image.open(io.BytesIO(base64.b64decode(u.split(',')[1]))); im.save(f'{root}/app/img/{k}.webp', quality=86); print(k, im.size)
        await b.close()
asyncio.run(main())
