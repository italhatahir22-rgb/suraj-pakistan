"""Run before every upload: puts a version number on each file so browsers fetch the new copies at once.   python stamp.py"""
import re, time
v = time.strftime('%Y%m%d%H%M'); s = open('index.html', encoding='utf-8').read()
s = re.sub(r'(app/[\w.-]+\.(?:js|css))(?:\?v=\d+)?"', lambda m: f'{m[1]}?v={v}"', s)
s = re.sub(r"<script>window\.VER=.*?</script>\n", '', s).replace('<script src="app/data-core', f"<script>window.VER='{v}'</script>\n<script src=\"app/data-core", 1)
open('index.html', 'w', encoding='utf-8').write(s); print('stamped', v)
