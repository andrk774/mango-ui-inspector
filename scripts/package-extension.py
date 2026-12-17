from pathlib import Path
import json
import hashlib
import zipfile

root = Path(__file__).resolve().parents[1]
version = json.loads((root / 'extension/manifest.json').read_text(encoding='utf-8'))['version']
target = root / f'mango-ui-inspector-{version}.zip'
files = sorted(p for p in (root / 'extension').rglob('*') if p.is_file())
files += [root / 'README.md', root / 'AUTO-CRAWL.md']
with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as archive:
    for source in files:
        archive.write(source, source.relative_to(root).as_posix())
with zipfile.ZipFile(target) as archive:
    assert archive.testzip() is None
    assert json.loads(archive.read('extension/manifest.json'))['version'] == version
    assert 'extension/background.js' in archive.namelist()
    assert all(n.startswith('extension/') or n in ('README.md', 'AUTO-CRAWL.md') for n in archive.namelist())
digest = hashlib.sha256(target.read_bytes()).hexdigest()
(root / 'SHA256SUMS.txt').write_text(f'{digest}  {target.name}\n', encoding='utf-8')
print(f'{target}: {len(files)} files, {target.stat().st_size} bytes; CRC OK')
print(f'SHA256: {digest}')
