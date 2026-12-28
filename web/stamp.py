"""Run after changing anything in docs/: python3 web/stamp.py

Adds ?v=<hash> to the script and stylesheet links, so a browser never pairs a new page with old saved files.
"""
import hashlib, pathlib, re

docs = pathlib.Path(__file__).resolve().parent.parent / "docs"
page = docs / "index.html"
h = hashlib.sha256()
for f in sorted([*docs.glob("*.js"), *docs.glob("*.css")]): h.update(f.read_bytes())
v = h.hexdigest()[:10]
page.write_text(re.sub(r'((?:src|href)="[\w-]+\.(?:js|css))(?:\?v=[0-9a-f]+)?"', rf'\1?v={v}"', page.read_text()))
print("version", v)
