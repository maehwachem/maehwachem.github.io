from pathlib import Path

root = Path(__file__).resolve().parent
text = (root / 'src/page.html').read_text()
for marker, filename in [('STYLE','style.css'),('CORE','core.js'),('APP','app.js')]:
    text = text.replace('/*'+marker+'*/', (root / 'src' / filename).read_text())
assert '/*STYLE*/' not in text and '/*CORE*/' not in text and '/*APP*/' not in text
(root / 'index.html').write_text(text)
print(f'Built science-dashboard/index.html ({len(text.encode())} bytes)')
