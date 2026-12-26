"""Закрытый комплект Neon Run. Код читает только локальные материалы и не отправляет их."""
import argparse
import csv
import hashlib
import io
import json
import re
import stat
import struct
import subprocess
import sys
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[1]
DOC = ROOT / 'docs/publishing'
OUT = ROOT / 'dist/NeonRun-publication.zip'
UPLOAD = ROOT / 'dist/NeonRun-uploads-draft.zip'
MEDIA = 'qa/evidence/media.tsv'
PLATFORMS = ('yandex', 'vk', 'ok', 'web', 'rustore')
DEVICES = ('desktop', 'mobile')
VERSION = json.loads((ROOT / 'package.json').read_text('utf-8'))['version']
RULES = list(csv.DictReader((DOC / 'inventory.tsv').read_text('utf-8').splitlines(), delimiter='\t'))
OMIT = {
    'yandex/products/*': 'Нет магазина в yandex-ads; не загружать внутренний справочник SKU.',
    'yandex/events/*': 'Тренировка дня встроена в игру, внешних промособытий нет.',
    'vk/attachments/*.{jpg,png,mp4,pdf}': 'Нет специального запроса; маршрут доступен в qa/review.md.',
    'ok/media/*': 'То же оформление. Проверить наследование после сохранения в ОК.',
    'rustore/tv/screens/*.{jpg,png}': 'Поддержка ТВ не заявлена.',
    'rustore/tv/banner.*': 'Управление пультом не реализовано.',
    'rustore/legal/terms.*': 'Android без продаж.',
    'rustore/legal/return.*': 'Нет внешней кассы на Android.',
    'rustore/ads/verification.md': 'В Android нет SDK рекламы.',
    'rustore/ads/app-ads.txt': 'Продавец рекламы не подключён; не публиковать фиктивный файл.',
}
SIGNED = 'rustore/build/*.{apk,aab}'
BUILDS = {'yandex/build/game.zip': 'yandex-ads.zip', 'vk/build/vk.zip': 'vk.zip',
          'ok/build/ok.zip': 'ok.zip', 'web/build/site.zip': 'site.zip',
          'web/offline/NeonRun.html': 'NeonRun.html'}
ART = {
    'brand/developer.png': (512, 512), 'yandex/common/icon.png': (512, 512),
    'yandex/common/cover.png': (800, 470), 'yandex/common/hero-desktop.png': (1560, 520),
    'yandex/common/hero-mobile.png': (1400, 1400), 'yandex/common/maskable.png': (512, 512),
    'vk/icons/universal-576.png': (576, 576), 'vk/icons/catalog-278.png': (278, 278),
    'vk/icons/small-150.png': (150, 150), 'vk/icons/favicon-32.png': (32, 32),
    'vk/images/snippet-1120.png': (1120, 630), 'rustore/icon.png': (512, 512),
    'web/preview/favicon.png': (32, 32), 'web/preview/app-icon.png': (512, 512),
    'web/preview/preview.png': (1120, 630),
}
GALLERIES = {
    'yandex/ru/desktop': (1280, 720), 'yandex/ru/mobile': (720, 1280),
    'vk/screenshots': (1200, 600), 'rustore/phone': (1600, 900),
    'rustore/tablet': (2560, 1440), 'commerce/icons': (256, 256)
}
FILMS = {
    'yandex/ru/gameplay-16x9.mp4': 'gameplay', 'yandex/ru/gameplay-9x16.mp4': 'portrait',
    'yandex/ru/ad-16x9.mp4': 'ad-wide', 'yandex/ru/ad-9x16.mp4': 'ad-tall',
    'vk/video/promo.mp4': 'gameplay', 'vk/video/highlight.mp4': 'highlight',
}
for cut in ('gameplay', 'portrait', 'video-161', 'video-241', 'portrait-161', 'portrait-241'):
    FILMS['sources/gameplay/ru/' + cut + '.mp4'] = cut


def require(ok, message):
    if not ok:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def run(*args):
    return subprocess.check_output(args, cwd=ROOT, text=True).strip()


def put(root, path, data):
    dest = root / path
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(data.encode('utf-8') if isinstance(data, str) else data)


def tsv(rows):
    out = io.StringIO()
    csv.writer(out, delimiter='\t', lineterminator='\n').writerows(rows)
    return out.getvalue()


def rules(config):
    require(len(RULES) == 64 and len({row['path'] for row in RULES}) == 64, 'Матрица ≠ 64')
    require(config.get('languages') == ['ru'], 'Только фактическая локаль ru')
    for key, allowed in [('platforms', PLATFORMS), ('devices', DEVICES)]:
        values = config[key]
        require(values and len(set(values)) == len(values) and set(values) <= set(allowed), key)
    require('ok' not in config['platforms'] or 'vk' in config['platforms'], 'ОК через VK Games требует vk')
    for row in RULES:
        if row['channel'] != 'common' and row['channel'] not in config['platforms']:
            continue
        path = row['path'].replace('{lang}', 'ru')
        if any(path.startswith('yandex/ru/' + device + '/') and device not in config['devices']
               for device in DEVICES):
            continue
        yield [row['channel'], row['rule'], path, row['min'], row['check']]


def init(dest, config, filled=False):
    rows = list(rules(config))
    dest.mkdir(parents=True, exist_ok=False)
    put(dest, 'channels.json', json.dumps(config, ensure_ascii=False, indent=2) + '\n')
    version = run('git', 'rev-parse', 'HEAD')
    if run('git', 'status', '--porcelain', '--untracked-files=no'):
        version += ' + local edits'
    date = datetime.now(timezone.utc).isoformat(timespec='seconds')
    info = f'Версия {VERSION} · {version} · комплект {date}\n\n'
    put(dest, 'release.md', info + (DOC / 'template.md').read_text('utf-8'))
    checklist = [['channel', 'rule', 'path', 'min', 'check', 'owner', 'status', 'evidence']]
    for row in rows:
        path = row[2]
        (dest / path).parent.mkdir(parents=True, exist_ok=True)
        status = 'Сверить' if not filled else 'Локальный материал'
        evidence = ''
        if path in OMIT:
            status, evidence = 'Неприменимо', OMIT[path]
        elif path == SIGNED:
            status, evidence = 'Блокер', 'Нужна подпись издателя. QA и demo недопустимы.'
        elif path == 'rustore/videos.md':
            status, evidence = 'Ожидает владельца', 'Нет публичных ссылок VK Видео.'
        elif filled:
            evidence = 'release.md: версия и дата; report.tsv и files.sha256: состав'
        checklist.append(row + ['Владелец игры', status, evidence])
    put(dest, 'checklist.tsv', tsv(checklist))


def cards(dest):
    text = (ROOT / 'docs/PUBLISHING.md').read_text('utf-8')
    fields = dict(re.findall(r'^\*\*(.+?)\*\*\n\n([^\n]+)', text, re.M))
    limits = {'Название': (1, 29), 'Слоган': (1, 32), 'Короткая подпись': (1, 70),
              'Описание для поиска': (50, 160), 'Об игре': (100, 1000), 'Как играть': (100, 1000),
              'Теги для выбора в кабинете': (1, 100)}
    for label, (lo, hi) in limits.items():
        require(lo <= len(fields[label]) <= hi, label)
    tags = fields['Теги для выбора в кабинете']
    keywords = [tag.strip() for tag in tags.split(',')]
    require(tags == tags.lower() and not tags.endswith('.') and len(keywords) <= 20
            and all(keywords) and len(', '.join(keywords)) <= 100, 'Теги с разделителями')

    def body(labels):
        return ''.join(f'## {key}\n\n{fields[key]}\n\n' for key in labels)
    put(dest, 'copy/ru/facts.md', '# Аркадная гонка · ru\n\n' + body(fields) +
        'Кампания: 27 глав, 500 мелодий, цели, звёзды и гараж. '
        'Локальный призрак, промежуточное время и разбор кубка. Отдельная регулировка музыки и эффектов.\n')
    put(dest, 'vk/card.md', '# VK Games · ru\n\n' +
        body(['Название', 'Слоган', 'Категория', 'Короткая подпись', 'Об игре']) +
        'Короткая подпись для каталога. Группа, контакты, возраст и уникальность имени требуют согласования.\n')
    put(dest, 'yandex/ru/card.md', '# Яндекс Игры · ru\n\n' +
        body([key for key in fields if key != 'Слоган']) +
        '## Технический комментарий разработчика\n\n'
        'Откройте «Старт» гостем. После финиша повторите заезд для сравнения с призраком. '
        'Кубок ×3 доступен до старта. Клавиатура и касание; реклама с наградой только по запросу. '
        'Новых продаж нет. См. launch.md перед обновлением существующей карточки.\n')
    app = json.loads((ROOT / 'promo/rustore/listing.json').read_text('utf-8'))
    require(0 < len(app['title']) <= 30 and 0 < len(app['short']) <= 80 and
            0 < len(app['description']) <= 4000 and len(app['tags']) <= 5, 'RuStore fields')
    require(app['versionName'] == VERSION and app['devices'] == ['phone'] and
            not any(app[key] for key in ('ads', 'purchases', 'externalPayments', 'accountRequired')), 'RuStore flags')
    review = 'Без регистрации и сети. Нажмите «Старт», поверните пальцем, нажмите «Нитро». Нажмите «Назад» для паузы. Магазина и рекламы нет.'
    require(len(review) <= 180, 'RuStore review')
    put(dest, 'rustore/card.md', f"""# {app['title']} · ru

{app['type']} / {app['category']}. {app['price']}. Смартфоны. Кадры планшета только для оценки.
Теги: {', '.join(app['tags'])}. Возраст, маркировку, поддержку и имя подтвердить до сохранения.

## Кратко

{app['short']}

## Полное описание

{app['description']}

## Что нового

{app['whatsNew']}

## Для проверки

{review}
""")


def products():
    catalog = json.loads((ROOT / 'promo/sku/catalog.json').read_text('utf-8'))
    currency = {'vk': 'голоса', 'ok': 'ОК', 'site': 'RUB', 'yandex': 'валюта из SDK'}
    rows = [['channel', 'locale', 'mode', 'id', 'type', 'amount', 'title', 'description',
             'icon', 'price', 'currency', 'grant', 'restore', 'refund', 'status']]
    ids = set()
    for product in catalog:
        sku = product['id']
        require(sku not in ids and product['price'] is None and product['icon'] == sku + '.png', sku)
        ids.add(sku)
        channels = set(currency) - ({'site'} if product['amount'] else set())
        require(set(product['channels']) == channels, sku)
        for channel in product['channels']:
            for mode in ('test', 'live'):
                rows.append([channel, 'ru', mode, sku, product['type'], product['amount'],
                             product['title_ru'], product['description_ru'], 'icons/' + product['icon'],
                             'не задана', currency[channel], 'резерв' if product['amount'] else 'навсегда',
                             'сверить профиль', 'сверить порядок с владельцем', 'выключено'])
    require(ids == {'prism_paint', 'aurora_kit', 'neon_run_100', 'neon_run_500'} and len(rows) == 29,
            'Состав каталога')
    return tsv(rows)


def populate(dest):
    init(dest, {'platforms': PLATFORMS, 'devices': DEVICES, 'languages': ['ru']}, True)
    for source in (DOC / 'kit').rglob('*'):
        require(not source.is_symlink(), 'Ссылка в материалах')
        if source.is_file():
            name = source.relative_to(DOC / 'kit').as_posix()
            safe_name(name)
            put(dest, name, source.read_bytes())
    cards(dest)
    put(dest, 'commerce/products.tsv', products())
    for name, file in BUILDS.items():
        put(dest, name, (ROOT / 'release' / file).read_bytes())
    with zipfile.ZipFile(ROOT / 'release/site.zip') as site:
        for name in ['favicon.png', 'app-icon.png', 'preview.png']:
            put(dest, 'web/preview/' + name, site.read(name))
    art = ROOT / 'dist/publication-art'
    for name in ART:
        if name.startswith('web/'):
            continue
        file = Path(name).name
        if file in ('maskable.png', 'hero-mobile.png', 'developer.png'):
            src = art / file
        else:
            src = ROOT / 'promo' / ('hero.png' if file == 'hero-desktop.png' else file)
        put(dest, name, src.read_bytes())
    for key, src in FILMS.items():
        put(dest, key, (ROOT / 'promo' / (src + '.mp4')).read_bytes())
    promo = ROOT / 'promo'
    for path, sources in {
        'rustore/phone': sorted((promo / 'rustore/screenshots').glob('*.jpg')),
        'rustore/tablet': sorted((art / 'tablet').glob('*.jpg')),
        'yandex/ru/desktop': [promo / x for x in ('action.jpg', 'gameplay.jpg', 'desktop-3.jpg')],
        'yandex/ru/mobile': [promo / x for x in ('mobile.jpg', 'mobile-2.jpg', 'mobile-3.jpg')],
        'vk/screenshots': sorted(promo.glob('vk-*.jpg')),
        'commerce/icons': sorted((promo / 'sku').glob('*.png')),
    }.items():
        for src in sources:
            put(dest, path + '/' + src.name, src.read_bytes())
    for file in ('car.webp', 'city.webp'):
        put(dest, 'sources/art/' + file, (ROOT / 'src/art' / file).read_bytes())
    put(dest, 'qa/evidence/builds.sha256', ''.join(
        sha((dest / file).read_bytes()) + '  ' + file + '\n' for file in BUILDS))
    put(dest, MEDIA, media_table(dest))


def safe_name(name):
    parts = name.split('/')
    require(not any(p in ('', '.', '..') or p.startswith('.') for p in parts)
            and not re.search(r'[\\:\x00-\x1f]', name)
            and not re.search(r'(^|/)(server|node_modules|profiles?)(/|$)|\.(key|pem|jks|keystore|p12|pfx|dpapi|db|sqlite|map)$', name, re.I),
            'Недопустимый путь: ' + name)


def unpackable(archive, limit):
    names = set()
    total = 0
    for entry in archive.infolist():
        safe_name(entry.orig_filename)
        require(entry.filename == entry.orig_filename, 'Изменённое имя в архиве')
        require(not stat.S_ISLNK(entry.external_attr >> 16) and not entry.flag_bits & 1, entry.filename)
        require(entry.filename.casefold() not in names and entry.file_size, 'Дубль или пустой: ' + entry.filename)
        names.add(entry.filename.casefold())
        total += entry.file_size
        require(total <= limit, 'Превышен размер ZIP после распаковки')
    require(archive.testzip() is None, 'CRC')


def game_zip(data):
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        unpackable(archive, 100_000_000)
        require('index.html' in archive.namelist() and b'<html' in archive.read('index.html'), 'Нет index.html')
        for file in archive.namelist():
            require(not file.lower().endswith(('.zip', '.apk', '.aab')), 'Вложенный файл ' + file)


def dimensions(data):
    if data.startswith(b'\x89PNG\r\n\x1a\n'):
        require(data[12:16] == b'IHDR' and data[24:26] == b'\x08\x02' and
                data.endswith(b'IEND\xaeB\x60\x82'), 'Требуется 24-битный RGB PNG')
        return struct.unpack('>II', data[16:24])
    require(data.startswith(b'\xff\xd8') and data.endswith(b'\xff\xd9'), 'JPEG')
    i = 2
    while i < len(data) - 8 and data[i] == 255:
        if data[i + 1] in (192, 194):
            return struct.unpack('>HH', data[i + 5:i + 9])[::-1]
        i += int.from_bytes(data[i + 2:i + 4], 'big') + 2
    raise ValueError('JPEG frame')


def film(path, name):
    metadata = json.loads(run('ffprobe', '-v', 'error', '-show_streams', '-of', 'json', path))
    streams = metadata['streams']
    silent = name == 'highlight'
    require([s['codec_name'] for s in streams] == (['h264'] if silent else ['h264', 'aac']), path)
    video = streams[0]
    seconds = (11 if silent else 5 if name.endswith(('-161', '-241')) else 12)
    vertical = name.startswith('portrait') or name == 'ad-tall'
    require((video['width'], video['height']) == ((720, 1280) if vertical else (1280, 720)), path)
    require(video['sample_aspect_ratio'] == '1:1' and video['pix_fmt'] == 'yuv420p'
            and video['avg_frame_rate'] == '25/1' and int(video['nb_frames']) == 25 * seconds, path)
    require(all(abs(float(s['duration']) - seconds) < 0.1 for s in streams)
            and path.stat().st_size <= 100_000_000, path)
    data = path.read_bytes()
    require(0 < data.find(b'moov') < data.find(b'mdat'), 'MP4 faststart')
    run('ffmpeg', '-xerror', '-v', 'error', '-threads', '1', '-i', path, '-f', 'null', '-')


def publisher(path, pin):
    require(path.suffix == '.apk' and re.fullmatch('[a-fA-F0-9]{64}', pin), 'Нужны release APK и SHA-256 издателя')
    signed = run('apksigner', 'verify', '--verbose', '--print-certs', path)
    require(re.findall(r'^Signer #\d+ certificate SHA-256 digest: (\w+)$', signed, re.M)
            == [pin.lower()], 'Сертификат не соответствует отпечатку')
    identities = re.findall(r'^Signer #\d+ certificate DN: (.+)$', signed, re.M)
    require(len(identities) == 1 and not re.search(
        r'Android\s+Debug|NeonRun\s+Local\s+Test\s+Only', identities[0], re.I),
        'Нет DN издателя либо обнаружена тестовая подпись')
    run('zipalign', '-c', '4', path)
    with zipfile.ZipFile(path) as apk, zipfile.ZipFile(ROOT / 'dist/android/NeonRun-unsigned.apk') as built:
        unpackable(apk, 100_000_000)
        require({name for name in apk.namelist() if not name.startswith('META-INF/')} == set(built.namelist())
                and all(apk.read(n) == built.read(n) for n in built.namelist()),
                'В APK не тот код, пакет, манифест или ресурсы. QA и demo запрещены.')


def matches(dest, pattern):
    directory, _, mask = pattern.rpartition('/')
    folder = dest / directory
    if not folder.is_dir():
        return []

    def accept(path):
        if path.name.startswith('.') or path.is_symlink() or not path.is_file() or not path.stat().st_size:
            return False
        if mask == '*':
            return True
        if mask.endswith('.*'):
            return path.stem == mask[:-2] and bool(path.suffix)
        if mask.endswith('}'):
            stem, suffixes = mask[:-1].split('.{')
            return ((stem == '*' or stem == path.stem) and path.suffix[1:].lower() in suffixes.split(','))
        if mask.startswith('*.'):
            return path.suffix.lower() == mask[1:].lower()
        return path.name == mask
    return sorted(p for p in folder.iterdir() if accept(p))


def media_table(dest):
    """Реестр строится по реальным байтам. Факт загрузки в кабинет записывают отдельно."""
    rows = [['path', 'language', 'device', 'pixels', 'bytes', 'seconds', 'audio', 'sha256',
             'upload', 'reopened_at']]
    probes = {}
    for path in sorted(dest.rglob('*')):
        name = path.relative_to(dest).as_posix()
        ext = path.suffix.lower()
        animation = name == 'vk/launch/animated.json'
        if not path.is_file() or (ext not in {'.png', '.jpg', '.jpeg', '.webp', '.mp4'} and not animation):
            continue
        data = path.read_bytes()
        digest = sha(data)
        seconds, audio = '-', '-'
        if animation:
            anim = json.loads(data)
            w, h = anim['w'], anim['h']
            require(anim['fr'] > 0 and anim['op'] > anim['ip'], name)
            seconds, audio = (anim['op'] - anim['ip']) / anim['fr'], 'no'
        elif ext in {'.webp', '.mp4'}:
            if digest not in probes:
                probes[digest] = json.loads(run('ffprobe', '-v', 'error', '-show_streams',
                                             '-of', 'json', path))['streams']
            streams = probes[digest]
            video = next(s for s in streams if s['codec_type'] == 'video')
            w, h = video['width'], video['height']
            if ext == '.mp4':
                seconds = video['duration']
                audio = 'yes' if any(s['codec_type'] == 'audio' for s in streams) else 'no'
        else:
            w, h = dimensions(data)
        device = 'both'
        if '/tablet/' in name:
            device = 'tablet-preview'
        elif '/desktop/' in name or 'hero-desktop' in name or (name.startswith('yandex/ru/') and w > h):
            device = 'desktop'
        elif '/mobile/' in name or '/phone/' in name or 'hero-mobile' in name or h > w:
            device = 'mobile'
        internal = name.startswith(('brand/', 'sources/', 'commerce/', 'rustore/tablet/'))
        rows.append([name, 'ru', device, f'{w}x{h}', len(data), seconds, audio, digest,
                     'internal' if internal else 'not uploaded', '-'])
    return tsv(rows)


def check_upgrade(pin, previous_pin, previous_code):
    if previous_pin or previous_code is not None:
        release = json.loads((ROOT / 'promo/rustore/listing.json').read_text('utf-8'))
        require(previous_code is not None and 0 < previous_code < release['versionCode'],
                'Для обновления нужен больший versionCode, чем у предыдущей установки')
        require(re.fullmatch('[a-fA-F0-9]{64}', previous_pin) and pin.lower() == previous_pin.lower(),
                'Нет подтверждения прежнего сертификата установки APK')


def upload_paths(dest):
    # Белый список для обмена с издателем. Ни API, ни доказательства, ни исходники
    # не попадают в передачу; матч по расширению сам по себе ничего не разрешает.
    yield from (name for name in BUILDS if not name.startswith('web/offline/'))
    yield from (name for name in ART if not name.startswith('brand/'))
    yield from (name for name in FILMS if not name.startswith('sources/'))
    yield 'vk/launch/animated.json'
    # Тексты для переноса издателем, не пакет для загрузки целиком.
    yield from ('copy/ru/facts.md', 'yandex/ru/card.md', 'vk/card.md', 'ok/card.md',
                'rustore/card.md', 'rustore/faq.md')
    for folder in ('rustore/phone', 'yandex/ru/mobile', 'yandex/ru/desktop', 'vk/screenshots'):
        for path in matches(dest, folder + '/*.{jpg,jpeg,png}'):
            yield path.relative_to(dest).as_posix()


def archive_subset(dest, output, entries):
    names = sorted(entries)
    tmp = output.with_suffix('.tmp')
    require(not tmp.is_symlink() and not output.is_symlink(), 'Ссылка вместо архива')
    with zipfile.ZipFile(tmp, 'w', compression=zipfile.ZIP_DEFLATED) as bundle:
        for name in names:
            safe_name(name)
            bundle.write(dest / name, name)
    with zipfile.ZipFile(tmp) as bundle:
        unpackable(bundle, 200_000_000)
        require(bundle.namelist() == names, 'Состав передачи')
        for name in names:
            require(bundle.read(name) == (dest / name).read_bytes(), 'Archive mismatch: ' + name)
    tmp.replace(output)
    print(sha(output.read_bytes()), output.name, len(names), 'files')


def audit(dest, draft=False, pin=''):
    require(not dest.is_symlink() and not (dest / 'channels.json').is_symlink(), 'Ссылка на комплект')
    files = {}
    casefolded = set()
    for p in sorted(dest.rglob('*')):
        require(not p.is_symlink(), 'Ссылка вместо файла: ' + str(p))
        if not p.is_file():
            continue
        name = p.relative_to(dest).as_posix()
        if name in ('report.tsv', 'files.sha256'):
            continue
        safe_name(name)
        require(name.casefold() not in casefolded, 'Дубль имени: ' + name)
        casefolded.add(name.casefold())
        require(p.stat().st_size, 'Пустой файл: ' + name)
        if name.lower().endswith(('.zip', '.apk', '.aab')):
            require(name in BUILDS or name.startswith('rustore/build/'), name)
        files[name] = sha(p.read_bytes())
    config = json.loads((dest / 'channels.json').read_text('utf-8'))
    rows = list(rules(config))
    for name in ('release.md', 'checklist.tsv'):
        require(name in files, name)
    checklist = list(csv.reader((dest / 'checklist.tsv').read_text('utf-8').splitlines(), delimiter='\t'))
    require([row[:5] for row in checklist[1:]] == rows, 'Чек-лист не соответствует выбранным каналам')
    report = [['channel', 'path', 'status', 'unique', 'evidence']]
    errors = []
    assigned = {'channels.json', 'release.md', 'checklist.tsv'}
    for channel, rule, pattern, minimum, _ in rows:
        names = [p.relative_to(dest).as_posix() for p in matches(dest, pattern)]
        assigned.update(names)
        count = len(set(files[n] for n in names))
        status = 'LOCAL'
        message = ', '.join(names)
        if not names and pattern in OMIT:
            status, message = 'N/A', OMIT[pattern]
        elif not names and pattern == SIGNED:
            status, message = 'BLOCKED', 'Нет выпуска с подписью издателя'
            if not draft:
                errors.append(pattern)
        elif not names and rule == 'optional':
            status = 'OPTIONAL'
        elif count < int(minimum) or count != len(names):
            status = 'MISSING/DUPLICATE'
            errors.append(pattern)
        elif pattern == SIGNED:
            require(len(names) == 1, 'Нужен один подписанный APK')
            publisher(dest / names[0], pin)
        elif pattern == 'rustore/videos.md':
            status = 'LINKS PENDING'
        report.append([channel, pattern, status, count, message])
    for name, file in BUILDS.items():
        channel = name.split('/')[0]
        if channel not in config['platforms']:
            continue
        if name not in files:
            errors.append(name)
            continue
        assigned.add(name)
        payload = (dest / name).read_bytes()
        if name.endswith('.zip'):
            game_zip(payload)
        require(payload == (ROOT / 'release' / file).read_bytes(), 'Не та сборка: ' + name)
    if 'yandex' in config['platforms']:
        assigned.add('yandex/ru/launch.md')
    require(not set(files) - assigned, 'Лишние файлы: ' + ', '.join(sorted(set(files) - assigned)))
    require(not errors, 'Отсутствуют или повторяются: ' + ', '.join(errors))
    decoded = set()
    recordings = {}
    for name, digest in files.items():
        path = dest / name
        if name.lower().endswith(('.png', '.jpg', '.jpeg')):
            file = PurePosixPath(name)
            expected = ART.get(str(file.with_suffix(file.suffix.lower())), GALLERIES.get(str(file.parent)))
            require(expected and dimensions(path.read_bytes()) == expected, 'Размер ' + name)
            cap = 5_000_000 if name.startswith('rustore/tablet/') else 3_000_000
            require(path.stat().st_size <= cap, name)
        elif name.endswith('.mp4'):
            require(name in FILMS and recordings.setdefault(FILMS[name], digest) == digest, name)
            if digest not in decoded:
                film(path, FILMS[name])
                decoded.add(digest)
        elif name == 'vk/launch/animated.json':
            animation = json.loads(path.read_text('utf-8'))
            require(animation['w'] == animation['h'] == 96 and path.stat().st_size <= 24000
                    and animation['layers'] and not animation['assets'], name)
        elif name == 'commerce/products.tsv':
            require(path.read_text('utf-8') == products(), name)
    for name in ('web/preview/favicon.png', 'web/preview/app-icon.png', 'web/preview/preview.png'):
        if 'web' in config['platforms']:
            with zipfile.ZipFile(dest / 'web/build/site.zip') as site:
                require(files.get(name) == sha(site.read(Path(name).name)), name)
    for sku in json.loads((ROOT / 'promo/sku/catalog.json').read_text('utf-8')):
        require('commerce/icons/' + sku['icon'] in files, sku['id'])
    if MEDIA in files:
        require((dest / MEDIA).read_text('utf-8') == media_table(dest), 'Устаревший реестр медиа')
    elif set(PLATFORMS) == set(config['platforms']):
        raise ValueError('Нет реестра медиа')
    put(dest, 'report.tsv', tsv(report))
    put(dest, 'files.sha256', ''.join(f'{digest}  {name}\n' for name, digest in files.items()))
    print(f'{len(rows)} rows; {len(files)} files; {len(decoded)} different MP4 decoded; '
          f'{sum(row[2] == "N/A" for row in report)} N/A; '
          f'{sum(row[2] == "BLOCKED" for row in report)} publisher block; no submission')


def pack():
    with tempfile.TemporaryDirectory() as work:
        dest = Path(work) / 'kit'
        populate(dest)
        audit(dest, True)
        OUT.parent.mkdir(exist_ok=True)
        archive_subset(dest, OUT, (p.relative_to(dest).as_posix() for p in dest.rglob('*') if p.is_file()))
        archive_subset(dest, UPLOAD, upload_paths(dest))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest='command', required=True)
    create = actions.add_parser('init')
    create.add_argument('folder', type=Path)
    create.add_argument('--platforms', default=','.join(PLATFORMS))
    create.add_argument('--languages', default='ru')
    create.add_argument('--devices', default=','.join(DEVICES))
    actions.add_parser('pack')
    check = actions.add_parser('check')
    check.add_argument('folder', nargs='?', type=Path)
    check.add_argument('--draft', action='store_true')
    check.add_argument('--certificate', default='')
    check.add_argument('--previous-certificate', default='')
    check.add_argument('--previous-code', type=int)
    args = parser.parse_args()
    if args.command == 'check':
        if args.draft and (args.previous_code is not None or args.previous_certificate):
            parser.error('Для проверки обновления нужен строгий режим с APK')
        check_upgrade(args.certificate, args.previous_certificate, args.previous_code)
    if args.command == 'init':
        init(args.folder, {key: getattr(args, key).split(',') for key in ('platforms', 'devices', 'languages')})
    elif args.command == 'pack':
        pack()
    elif args.folder:
        audit(args.folder, args.draft, args.certificate)
    else:
        with tempfile.TemporaryDirectory() as work, zipfile.ZipFile(OUT) as archive:
            unpackable(archive, 200_000_000)
            archive.extractall(work)
            audit(Path(work), args.draft, args.certificate)
            for file in ['report.tsv', 'files.sha256']:
                require(archive.read(file) == (Path(work) / file).read_bytes(), file + ' diverged')


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, zipfile.BadZipFile, subprocess.CalledProcessError) as error:
        print(error, file=sys.stderr)
        sys.exit(1)
    except OSError as error:
        print(error, file=sys.stderr)
        sys.exit(2)
