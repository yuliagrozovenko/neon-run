"""Прилагаем только разрешённые для передачи APK и файлы карточки, без ключей."""
from pathlib import Path
import hashlib
import json
import subprocess
import zipfile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'dist'
CARD = ROOT / 'promo/rustore'
APK = OUT / 'android'


def require(ok, text):
    if not ok:
        raise ValueError(text)


def dimensions(data):
    require(data.startswith(b'\xff\xd8') and data.endswith(b'\xff\xd9'), 'Invalid JPEG')
    pos = 2
    while pos < len(data) - 8:
        require(data[pos] == 255, 'JPEG marker')
        if data[pos+1] in (0xc0, 0xc2):
            return int.from_bytes(data[pos+7:pos+9], 'big'), int.from_bytes(data[pos+5:pos+7], 'big')
        pos += 2 + int.from_bytes(data[pos+2:pos+4], 'big')
    raise ValueError('Missing JPEG frame')


def digest(data):
    return hashlib.sha256(data).hexdigest()


def package():
    info = json.loads((CARD / 'listing.json').read_text(encoding='utf-8'))
    require(0 < len(info['title']) <= 30 and 0 < len(info['short']) <= 80 and
            0 < len(info['description']) <= 4000, 'Store copy')
    version = json.loads((ROOT / 'package.json').read_text())['version']
    require(info['versionName'] == version and info['versionCode'] == 10400 and
            info['packageCandidate'] == 'ru.yuliagrozovenko.neonrun', 'Release metadata')
    icon = (ROOT / 'promo/icon.png').read_bytes()
    require(icon[:8] == b'\x89PNG\r\n\x1a\n' and icon[16:24] == (512).to_bytes(4, 'big') * 2 and
            icon[25] == 2 and b'tRNS' not in icon and len(icon) <= 3_000_000, 'Opaque 512px RGB icon')
    files = {'card/icon.png': icon, 'BUILD-AND-SIGN.md': (ROOT / 'docs/RUSTORE.md').read_bytes()}
    for name in ['listing.json', 'review.md']:
        files['card/' + name] = (CARD / name).read_bytes()
    pictures = sorted((CARD / 'screenshots').glob('*.jpg'))
    require(3 <= len(pictures) <= 10, 'Phone screenshot count')
    for file in pictures:
        data = file.read_bytes()
        require(dimensions(data) == (1600, 900) and len(data) <= 3_000_000, file.name)
        files['card/screenshots/' + file.name] = data
    checks = {name: sha for sha, name in (line.split() for line in (APK / 'SHA256SUMS.txt').read_text().splitlines())}
    for variant in ('qa', 'demo', 'unsigned'):
        app = APK / ('NeonRun-' + variant + '.apk')
        content = app.read_bytes()
        require(checks[app.name] == digest(content), app.name)
        client = OUT / ('rustore-demo' if variant == 'demo' else 'rustore') / 'index.html'
        with zipfile.ZipFile(app) as data:
            require(data.read('assets/index.html') == client.read_bytes(), 'Stale APK')
        files[('owner-only/' if variant == 'unsigned' else 'test-only/') + app.name] = content
    revision = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    if subprocess.check_output(['git', 'status', '--porcelain'], cwd=ROOT):
        revision += ' + local edits'
    files['SOURCE.txt'] = (revision + '\n').encode()
    files['SHA256SUMS.txt'] = ''.join(digest(data) + '  ' + name + '\n' for name, data in files.items()).encode()
    archive = OUT / 'NeonRun-RuStore-alpha.zip'
    with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as z:
        for name, data in files.items():
            z.writestr(name, data)
    with zipfile.ZipFile(archive) as z:
        require(z.testzip() is None and all(z.read(k) == v for k, v in files.items()), 'Archive contents')
    print(digest(archive.read_bytes()), archive.name, revision, len(files), 'files')


if __name__ == '__main__':
    package()
