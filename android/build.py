"""Android SDK 36 + JDK 21. Не читает и не создаёт постоянный ключ издателя."""
from pathlib import Path
import os
import secrets
import shutil
import subprocess
import tempfile
import zipfile
import hashlib
import json

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'dist/android'
SDK = Path(os.environ.get('ANDROID_HOME') or os.environ['ANDROID_SDK_ROOT'])
JAR = SDK / 'platforms/android-36/android.jar'
TOOLS = SDK / 'build-tools/36.0.0'
BASE = 'ru.yuliagrozovenko.neonrun'
VARIANTS = [
    ('qa', 'rustore', '.qa', 'Неоновый заезд QA'),
    ('demo', 'rustore-demo', '.demo', 'Неоновый заезд Демо'),
    ('unsigned', 'rustore', '', 'Неоновый заезд'),
]


def run(*args, **kwargs):
    return subprocess.run(args, cwd=ROOT, check=True, **kwargs)


def require(ok, text):
    if not ok:
        raise ValueError(text)


def build(tmp):
    classes = tmp / 'classes'
    dex = tmp / 'dex'
    res = tmp / 'res'
    assets = tmp / 'assets'
    icon = res / 'drawable-nodpi/icon.png'
    for folder in (classes, dex, icon.parent, assets):
        folder.mkdir(parents=True)
    shutil.copyfile(ROOT / 'promo/icon.png', icon)
    compiled = tmp / 'compiled.zip'
    run(TOOLS / 'aapt2', 'compile', '--dir', res, '-o', compiled)
    run('javac', '-source', '8', '-target', '8', '-classpath', JAR,
        '-encoding', 'UTF-8', '-d', classes, 'android/MainActivity.java')
    run(TOOLS / 'd8', '--min-api', '26', '--lib', JAR, '--output', dex, *sorted(classes.rglob('*.class')))
    template = (ROOT / 'android/AndroidManifest.xml').read_text(encoding='utf-8')
    version = json.loads((ROOT / 'package.json').read_text())['version']
    key = tmp / 'local.p12'
    env = dict(os.environ, LOCAL_PASS=secrets.token_hex(24))
    run('keytool', '-genkeypair', '-keystore', key, '-storetype', 'PKCS12',
        '-storepass:env', 'LOCAL_PASS', '-keypass:env', 'LOCAL_PASS', '-alias', 'test',
        '-dname', 'CN=NeonRun Local Test Only', '-keyalg', 'RSA', '-keysize', '2048',
        '-validity', '365', env=env)
    for name, mode, suffix, title in VARIANTS:
        package = BASE + suffix
        manifest = tmp / 'AndroidManifest.xml'
        manifest.write_text(template.replace('__PACKAGE__', package).replace('__TITLE__', title), encoding='utf-8')
        content = (ROOT / 'dist' / mode / 'index.html').read_bytes()
        (assets / 'index.html').write_bytes(content)
        raw = tmp / 'raw.apk'
        run(TOOLS / 'aapt2', 'link', '-I', JAR, '--manifest', manifest, '-A', assets, '-o', raw, compiled)
        with zipfile.ZipFile(raw, 'a', zipfile.ZIP_DEFLATED) as z:
            z.writestr(zipfile.ZipInfo('classes.dex'), (dex / 'classes.dex').read_bytes())
        apk = OUT / f'NeonRun-{name}.apk'
        aligned = tmp / 'aligned.apk' if suffix else apk
        run(TOOLS / 'zipalign', '-f', '4', raw, aligned)
        if suffix:
            run(TOOLS / 'apksigner', 'sign', '--ks', key, '--ks-pass', 'env:LOCAL_PASS',
                '--key-pass', 'env:LOCAL_PASS', '--v4-signing-enabled', 'false', '--out', apk, aligned, env=env)
            run(TOOLS / 'apksigner', 'verify', '--verbose', apk)
        run(TOOLS / 'zipalign', '-c', '4', apk)
        info = run(TOOLS / 'aapt', 'dump', 'badging', apk, capture_output=True, text=True).stdout
        for need in [f"package: name='{package}' versionCode='10400' versionName='{version}'",
                     "sdkVersion:'26'", "targetSdkVersion:'36'", f"application-label:'{title}'",
                     f"launchable-activity: name='{BASE}.MainActivity'"]:
            require(need in info, need)
        require('uses-permission' not in info and 'application-debuggable' not in info, 'Permissions or debug')
        with zipfile.ZipFile(apk) as z:
            require(z.testzip() is None, 'Invalid CRC')
            require(z.read('assets/index.html') == content, 'Other client')
            require(z.read('classes.dex') == (dex / 'classes.dex').read_bytes(), 'Other dex')
            require(not any(f.startswith('META-INF/') and not suffix for f in z.namelist()), 'Unexpected signature')
        print(f'{package} SDK 26→36 {version} client={hashlib.sha256(content).hexdigest()} OK')
    lines = [f'{hashlib.sha256(file.read_bytes()).hexdigest()}  {file.name}\n' for file in sorted(OUT.glob('NeonRun-*.apk'))]
    require(len(lines) == len(VARIANTS), 'Unexpected APK')
    (OUT / 'SHA256SUMS.txt').write_text(''.join(lines), encoding='ascii')
    print(''.join(lines))


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as work:
        build(Path(work))
