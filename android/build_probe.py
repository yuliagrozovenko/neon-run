"""Локальная сборка исключённого из всех релизов Android-инструмента CI."""
from pathlib import Path
import os
import secrets
import tempfile
import zipfile
from build import JAR, ROOT, TOOLS, run


def build_probe(work):
    files = ROOT / 'android/probe'
    cls, dex = work / 'classes', work / 'dex'
    cls.mkdir()
    dex.mkdir()
    raw, aligned = work / 'raw.apk', work / 'aligned.apk'
    out = ROOT / 'dist/android-test-tools/neon-probe.apk'
    out.parent.mkdir(parents=True, exist_ok=True)
    run('javac', '-source', '8', '-target', '8', '-classpath', JAR, '-encoding', 'UTF-8',
        '-d', cls, files / 'RacingReadings.java')
    run(TOOLS / 'd8', '--min-api', '26', '--lib', JAR, '--output', dex, *sorted(cls.rglob('*.class')))
    run(TOOLS / 'aapt2', 'link', '-I', JAR, '--manifest', files / 'AndroidManifest.xml', '-o', raw)
    with zipfile.ZipFile(raw, 'a', zipfile.ZIP_DEFLATED) as archive:
        archive.write(dex / 'classes.dex', 'classes.dex')
    run(TOOLS / 'zipalign', '-f', '4', raw, aligned)
    tmp_key = work / 'probe.p12'
    env = dict(os.environ, PROBE_PASS=secrets.token_hex(24))
    run('keytool', '-genkeypair', '-keystore', tmp_key, '-storetype', 'PKCS12', '-storepass:env',
        'PROBE_PASS', '-keypass:env', 'PROBE_PASS', '-alias', 'test', '-dname', 'CN=Neon CI Probe Only',
        '-keyalg', 'RSA', '-keysize', '2048', '-validity', '7', env=env)
    run(TOOLS / 'apksigner', 'sign', '--ks', tmp_key, '--ks-pass', 'env:PROBE_PASS', '--key-pass',
        'env:PROBE_PASS', '--v4-signing-enabled', 'false', '--out', out, aligned, env=env)
    run(TOOLS / 'apksigner', 'verify', out)
    info = run(TOOLS / 'aapt', 'dump', 'badging', out, capture_output=True, text=True).stdout
    assert "name='ru.yuliagrozovenko.neonprobe'" in info and 'uses-permission:' not in info


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as tmp:
        build_probe(Path(tmp))
