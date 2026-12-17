"""Verify a locally exported crawl without printing page contents or private URLs."""
import argparse
import json
import struct
import zipfile
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('archive', type=Path)
parser.add_argument('--output', type=Path)
args = parser.parse_args()
with zipfile.ZipFile(args.archive) as archive:
    assert archive.testzip() is None, 'ZIP CRC mismatch'
    names = set(archive.namelist())
    report = json.loads(archive.read('report.json'))
    pages = [json.loads(archive.read(n)) for n in sorted(names)
             if n.startswith('pages/') and n.endswith('.json')]
    images = []
    for name in sorted(names):
        if not name.endswith('.png'):
            continue
        data = archive.read(name)
        assert data[:8] == b'\x89PNG\r\n\x1a\n', 'Invalid PNG signature'
        width, height = struct.unpack('>II', data[16:24])
        assert width > 0 and height > 0
        images.append({'file': name, 'width': width, 'height': height})
    for page in pages:
        assert all(s['file'] in names for s in page.get('screenshots', []))
    result = {
        'archive': args.archive.name,
        'bytes': args.archive.stat().st_size,
        'origin': report['origin'],
        'status': report['status'],
        'pages': len(pages),
        'screenshots': len(images),
        'page_errors': sum(bool(p.get('error')) for p in pages),
        'partial_pages': sum(bool(p.get('partial')) for p in pages),
        'pages_with_controls': sum(bool(p.get('report', {}).get('controls')) for p in pages),
        'crc_ok': True,
        'png_dimensions': images,
    }
if args.output:
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(result, ensure_ascii=False, indent=2))
