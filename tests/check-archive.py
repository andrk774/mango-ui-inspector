from pathlib import Path
import json
import zipfile

root = Path(__file__).resolve().parents[1]
results = json.loads((root / 'reports/auto-crawl/results.json').read_text(encoding='utf-8'))
with zipfile.ZipFile(root / 'reports/auto-crawl/site.zip') as z:
    assert z.testzip() is None
    report = json.loads(z.read('report.json'))
    assert len(report['pages']) == 4
    screenshots = len([n for n in z.namelist() if n.endswith('.png')])
    assert screenshots == results['screenshots'] and screenshots >= 4
    assert all(not n.startswith('/') and '..' not in n.split('/') for n in z.namelist())
    print(f'PASS: ZIP CRC, 4 page reports, {screenshots} PNG images and relative paths')
