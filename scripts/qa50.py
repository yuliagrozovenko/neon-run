"""50 последовательных циклов с отдельными журналами; не подменяет Android CI."""
import argparse
import datetime as dt
import hashlib
import json
from pathlib import Path
import subprocess
import time
import zipfile


def git(*args):
    return subprocess.check_output(['git', *args], text=True).strip()


def now():
    return dt.datetime.now(dt.timezone.utc).isoformat()


def sha(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def candidate():
    if git('status', '--porcelain', '--untracked-files=normal'):
        raise RuntimeError('Нужен чистый checkout, а журнал — вне дерева проекта')
    return {'commit': git('rev-parse', 'HEAD'), 'tree': git('rev-parse', 'HEAD^{tree}')}


def apk_assets():
    # Каждый раз сопоставляем именно автономный WebView-клиент с APK этой серии.
    apk = Path('dist/android/NeonRun-unsigned.apk')
    with zipfile.ZipFile(apk) as z:
        names = z.namelist()
        html = [name for name in names if name.startswith('assets/') and name.endswith('.html')]
        assert len(html) == 1 and z.testzip() is None
        assert z.read(html[0]) == Path('dist/rustore/index.html').read_bytes()
    return sha(apk)


def series(output, first, through):
    root = Path.cwd().resolve()
    out = output.resolve()
    if not (root / 'src/scene.js').is_file() or out.is_relative_to(root):
        raise SystemExit('Запускайте из корня игры, путь журнала укажите вне checkout')
    identity = candidate()
    out.mkdir(parents=True, exist_ok=True)
    identity['unsignedAPK'] = apk_assets()
    identity['dossier'] = sha(Path('dist/NeonRun-publication.zip'))
    identity['uploads'] = sha(Path('dist/NeonRun-uploads-draft.zip'))
    record = out / 'candidate.json'
    if record.exists():
        if json.loads(record.read_text()) != identity:
            raise RuntimeError('Серия относится к другим байтам; нужен новый каталог')
    else:
        record.write_text(json.dumps(identity, indent=2) + '\n')
    widths = [320, 360, 390, 430, 667, 740, 844, 1024, 1280, 1440]
    heights = [568, 640, 844, 768, 375, 360, 390, 768, 720, 900]
    for i in range(1, through + 1):
        n = f'{i:02d}'
        result = out / (n + '.json')
        log = out / (n + '.log')
        if result.exists():
            r = json.loads(result.read_text())
            if r.get('candidate') != identity or r.get('cycle') != i or r.get('status') != 'passed' or sha(log) != r['logSHA256']:
                raise RuntimeError('Нельзя продолжить журнал со сбойным или изменённым циклом ' + n)
            continue
        if i < first:
            raise RuntimeError('Отсутствует результат предыдущей части: ' + n)
        if log.exists():
            raise RuntimeError('Незавершённый журнал ' + n + '; сохраните его перед новым запуском')
        index = (i - 1) % 10
        w, h = widths[index], heights[index] + 4 * ((i - 1) // 10)
        cmds = [
            ['npm', 'run', 'verify'],
            ['node', 'scripts/check-ui-route.mjs', str(i)],
            ['node', 'scripts/check-catalog.mjs', str(w), str(h), str(1 + i % 2)],
            ['node', 'scripts/check-score.mjs'],
            ['python3', '-B', 'android/test_emulator.py'],
            ['npm', 'run', 'check:publication'],
        ]
        start = time.monotonic()
        r = {'cycle': i, 'candidate': identity, 'start': now(), 'status': 'failed', 'steps': []}
        print(n, 'start', r['start'], flush=True)
        try:
            with log.open('xb') as f:
                for args in cmds:
                    f.write(('\n' + now() + ' $ ' + ' '.join(args) + '\n').encode()); f.flush()
                    ret = subprocess.run(args, stdout=f, stderr=subprocess.STDOUT, timeout=1200)
                    r['steps'].append({'args': args, 'exit': ret.returncode})
                    ret.check_returncode()
                assert apk_assets() == identity['unsignedAPK']
                assert sha(Path('dist/NeonRun-publication.zip')) == identity['dossier']
                assert sha(Path('dist/NeonRun-uploads-draft.zip')) == identity['uploads']
                with zipfile.ZipFile('dist/NeonRun-uploads-draft.zip') as upload:
                    assert upload.testzip() is None
                assert candidate()['commit'] == identity['commit']
            r['status'] = 'passed'
        finally:
            r.update(end=now(), elapsedSeconds=round(time.monotonic() - start, 3), logSHA256=sha(log))
            result.write_text(json.dumps(r, ensure_ascii=False, indent=2) + '\n')
            print(n, r['status'], r['elapsedSeconds'], flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--first', type=int, default=1, help='предыдущие номера обязаны иметь проверенный журнал')
    parser.add_argument('--through', type=int, default=50, help='последний номер этого этапа включительно')
    opts = parser.parse_args()
    if not 1 <= opts.first <= opts.through <= 50:
        parser.error('Диапазон должен входить в 1..50')
    series(opts.output, opts.first, opts.through)
