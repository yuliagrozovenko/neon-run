"""Make a data-only candidate. This job has no deployment or signing credentials."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import subprocess
import zipfile

CONFIG = json.loads((Path(__file__).parent/'release.json').read_text('utf8'))
LIMIT = 100 * 1024 * 1024
ALLOWED = frozenset('.html .css .js .mjs .png .svg .webp .jpg .jpeg .avif .ico .woff .woff2 .otf .ttf .txt .mp3 .ogg .wav .json .webmanifest .wasm .bin .glb'.split())

def check(ok, reason):
    if not ok:
        raise ValueError(reason)

def version():
    v = CONFIG.get('version') or json.loads(Path('package.json').read_text('utf8'))['version']
    check(re.fullmatch(r'(?:0|[1-9][0-9]{0,5})(?:\.(?:0|[1-9][0-9]{0,5})){2}', v), 'Invalid version')
    return v

def git(*args):
    return subprocess.check_output(['git', *args], text=True).strip()

def source(event):
    sha = git('rev-parse', 'HEAD')
    check(os.environ['GITHUB_REPOSITORY'] == CONFIG['repo'], 'Repository mismatch')
    check(sha == os.environ['GITHUB_SHA'] and re.fullmatch('[0-9a-f]{40}', sha), 'Checkout mismatch')
    tag = None
    publishing = event == 'release' or (event == 'workflow_dispatch' and os.environ.get('XSP_MODE') == 'publish')
    compatible = False
    if publishing or (event == 'push' and os.environ.get('GITHUB_REF') == 'refs/heads/main'):
        for part, expected in {'server': '44692391238bf0116a90f5f06daed25994423a3f'}.items():
            try:
                actual = git('rev-parse', '--verify', '--quiet', 'HEAD:' + part)
            except subprocess.CalledProcessError:
                actual = None
            if actual != expected:
                check(not publishing, 'Server contract changed, review before deployment: ' + part)
                break
        else:
            compatible = True
    if os.environ['GITHUB_REF_TYPE'] == 'tag':
        tag = os.environ['GITHUB_REF_NAME']
        check(event == 'release' or (event == 'push' and os.environ.get('NEW_TAG') == 'true'), 'Expected a new push tag')
        check(tag == 'xsenplay-v' + version(), 'Package and tag versions differ')
        check(CONFIG['base'] == 'main', 'Integrate release sources into main first')
        check(git('rev-parse', 'refs/remotes/origin/main') == sha, 'Only current main can be tagged')
        check(git('rev-parse', 'refs/tags/' + tag + '^{commit}') == sha, 'Tag mismatch')
    return dict(schema=1, repository=CONFIG['repo'], game=CONFIG['game'], commit=sha,
                version=version(), tag=tag, event=event, run=os.environ['GITHUB_RUN_ID'],
                attempt=os.environ['GITHUB_RUN_ATTEMPT'], production=False, server_compatible=compatible)

def validate(name):
    parts = name.split('/')
    check(len(name)<=220 and len(parts)<=9 and all(
        re.fullmatch(r'[a-zA-Z0-9_-][a-zA-Z0-9._-]*', part) for part in parts),
        'Invalid entry name')
    check(PurePosixPath(name).suffix.lower() in ALLOWED, 'Unexpected file format')
    check(not any(p.lower() in {'node_modules','backups','server','database'} for p in parts), 'Unexpected folder')

def package(path, dest):
    check(not path.is_symlink() and path.exists(), 'Missing output ' + str(path))
    if path.is_dir():
        size = 0
        with zipfile.ZipFile(dest,'x') as out:
            for item in sorted(path.rglob('*')):
                check(not item.is_symlink(), 'Symbolic link in build')
                if item.is_dir():
                    continue
                name = item.relative_to(path).as_posix()
                validate(name)
                size += item.stat().st_size
                check(item.is_file() and size <= LIMIT, 'Oversized output')
                out.writestr(zipfile.ZipInfo(name, (2026,1,1,0,0,0)), item.read_bytes(),
                             compress_type=zipfile.ZIP_DEFLATED)
    else:
        check(path.is_file() and path.stat().st_size <= LIMIT, 'Oversized archive')
        dest.write_bytes(path.read_bytes())

def audit(path, channel):
    with zipfile.ZipFile(path) as z:
        rows = z.infolist()
        check(1 <= len(rows) <= 2500 and sum(x.file_size for x in rows) <= LIMIT, 'Invalid size')
        check(len(set(x.filename.casefold() for x in rows)) == len(rows), 'Duplicate entry')
        check('index.html' in z.namelist() and z.getinfo('index.html').file_size, 'Missing root index.html')
        tags = set()
        for info in rows:
            validate(info.filename)
            check(info.orig_filename == info.filename and stat.S_IFMT(info.external_attr >> 16) in (0,stat.S_IFREG), 'Invalid entry type')
            data = z.read(info)
            if info.filename.endswith(('.html','.js','.mjs')):
                for marker in (b'YaGames', b'/sdk.js', b'VKWebAppInit'):
                    if marker in data:
                        tags.add(marker)
        if channel == 'yandex':
            check({b'YaGames',b'/sdk.js'} <= tags, 'Yandex Games SDK missing')
        if channel == 'vk':
            check(b'VKWebAppInit' in tags, 'VK Bridge missing')
    return hashlib.sha256(path.read_bytes()).hexdigest()

def contents(archives):
    """Digest channel, relative path and bytes. ZIP timestamps and compression do not count."""
    if set(archives) not in ({'web.zip'}, {'web.zip', 'site.zip'}):
        raise ValueError('Missing web channel')
    rows = []
    for channel, raw in sorted(archives.items()):
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            entries = [i for i in z.infolist() if not i.is_dir()]
            names = {i.filename.casefold() for i in entries}
            if not (0 < len(entries) == len(names) <= 2500 and 'index.html' in names
                    and sum(i.file_size for i in entries) <= 100 * 1024**2):
                raise ValueError('Invalid game archive')
            for item in sorted(entries, key=lambda i: i.filename):
                digest = hashlib.sha256(z.read(item)).hexdigest()
                rows.append([channel, item.filename, digest])
    return hashlib.sha256(json.dumps(rows, separators=(',', ':')).encode()).hexdigest()


def collect(out, meta):
    out.mkdir(parents=True,exist_ok=False)
    files = {}
    for channel, path in CONFIG['inputs'].items():
        check(channel in ('site','web','yandex','vk','android'), 'Unexpected channel')
        src = Path(path.replace('{version}',meta['version']))
        check(not src.is_absolute() and '..' not in src.parts and src.resolve().is_relative_to(Path.cwd()), 'Invalid source')
        dest = out/(channel+'.zip')
        package(src, dest)
        files[dest.name] = audit(dest, channel)
        if src.parent == Path('release'):
            hashes = dict(line.split('  ',1)[::-1] for line in Path('release/SHA256SUMS.txt').read_text().splitlines())
            check(hashes[src.name] == files[dest.name], 'Native checksum mismatch')
    check('web.zip' in files, 'Missing web input')
    digest = contents({k:(out/k).read_bytes() for k in ('web.zip','site.zip') if k in files})
    if os.environ.get('GITHUB_OUTPUT'):
        with open(os.environ['GITHUB_OUTPUT'],'a') as f:
            print('digest='+digest,file=f)
            print('source='+meta['version'],file=f)
    manifest = dict(meta, web_digest=digest, files=files, sources=CONFIG['inputs'], pending=CONFIG['pending'])
    (out/'candidate.json').write_text(json.dumps(manifest, indent=2,ensure_ascii=False)+'\n','utf8')
    print(json.dumps(manifest, ensure_ascii=False))

if __name__ == '__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('action',choices=['check','collect'])
    parser.add_argument('--out',type=Path)
    args=parser.parse_args()
    info=source(os.environ['GITHUB_EVENT_NAME'])
    if args.action == 'collect':
        collect(args.out, info)
    else:
        print(info)
