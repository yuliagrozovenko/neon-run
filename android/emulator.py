"""Запуск только на собственном временном AVD в GitHub-hosted CI."""
import os
import re
import subprocess
import time
import xml.etree.ElementTree as ET
from pathlib import Path

OUT = Path('dist/android')
SCREEN = Path('dist/android-screens')
PACKAGE = 'ru.yuliagrozovenko.neonrun'
SERIAL = 'emulator-5570'


def hosted_avd():
    env = os.environ
    if (env.get('GITHUB_ACTIONS') != 'true' or env.get('RUNNER_ENVIRONMENT') != 'github-hosted'
            or env.get('ANDROID_SERIAL') != SERIAL):
        raise RuntimeError('Только собственный временный AVD на GitHub-hosted runner')
    runner = Path(env['RUNNER_TEMP']).resolve(strict=True)
    home = Path(env['ANDROID_AVD_HOME']).resolve(strict=True)
    name = env['NEON_AVD']
    expected = f"neon-{env['GITHUB_RUN_ID']}-{env['GITHUB_RUN_ATTEMPT']}-{home.suffix[1:]}"
    if (home.parent != runner or not re.fullmatch(r'neon-avd\.[a-zA-Z0-9]{8}', home.name)
            or name != expected or not re.fullmatch(r'neon-\d+-\d+-[a-zA-Z0-9]{8}', name)):
        raise RuntimeError('Неверное имя или расположение AVD')
    return name


def adb(*args, timeout=60):
    return subprocess.check_output(['adb', '-s', SERIAL, *args], timeout=timeout)


def shell(*args):
    return adb('shell', *args).decode().strip()


def owned():
    expected = hosted_avd()
    actual = adb('emu', 'avd', 'name').decode().splitlines()
    if not actual or actual[0].strip() != expected:
        raise RuntimeError('Чужой AVD')
    if shell('getprop', 'ro.kernel.qemu') != '1' and shell('getprop', 'ro.boot.qemu') != '1':
        raise RuntimeError('Ожидался эмулятор')


def boot():
    hosted_avd()
    adb('wait-for-device', timeout=180)
    for _ in range(120):
        if shell('getprop', 'sys.boot_completed') == '1':
            break
        time.sleep(2)
    else:
        raise TimeoutError('Android не запустился')
    owned()
    shell('input', 'keyevent', '82')
    shell('cmd', 'connectivity', 'airplane-mode', 'enable')
    if shell('settings', 'get', 'global', 'airplane_mode_on') != '1':
        raise RuntimeError('Не включился режим полёта')


def start(variant):
    if variant not in ('qa', 'demo'):
        raise ValueError(variant)
    owned()
    package = PACKAGE + '.' + variant
    adb('install', '-r', str(OUT / ('NeonRun-' + variant + '.apk')))
    shell('am', 'start', '-W', '-n', package + '/' + PACKAGE + '.MainActivity')
    return package


def capture(name):
    (SCREEN / (name + '.png')).write_bytes(adb('exec-out', 'screencap', '-p'))


def visible(package, text, tap=False):
    for _ in range(8):
        time.sleep(0.5)
        if 'dumped to' not in shell('uiautomator', 'dump', '/sdcard/neon-window.xml').lower():
            continue
        output = adb('exec-out', 'cat', '/sdcard/neon-window.xml')
        start = output.find(b'<hierarchy')
        end = output.find(b'</hierarchy>')
        if start < 0 or end < 0:
            continue
        tree = ET.fromstring(output[start:end + len(b'</hierarchy>')])
        for node in tree.iter('node'):
            if node.get('package') != package:
                continue
            label = (node.get('text', '') + ' ' + node.get('content-desc', '')).strip().casefold()
            if label.startswith(text.casefold()):
                if tap:
                    a, b, c, d = map(int, re.findall(r'\d+', node.get('bounds')))
                    shell('input', 'tap', str((a+c)//2), str((b+d)//2))
                print('OK', text, flush=True)
                return
    raise AssertionError('Нет элемента: ' + text)


def main():
    boot()
    SCREEN.mkdir(exist_ok=True)
    qa = start('qa')
    visible(qa, 'Старт')
    capture('01-splash')
    visible(qa, 'Старт', tap=True)
    visible(qa, 'Нитро')
    capture('02-race')
    shell('input', 'keyevent', '4')
    visible(qa, 'Продолжить')
    visible(qa, 'Гараж', tap=True)
    visible(qa, 'Рубин')
    shell('input', 'keyevent', '4')
    visible(qa, 'Продолжить', tap=True)
    visible(qa, 'Нитро')
    shell('input', 'keyevent', '3')
    time.sleep(3)
    owned()
    shell('am', 'force-stop', qa)
    adb('reboot')
    time.sleep(6)
    boot()
    qa = start('qa')
    visible(qa, 'Продолжить')
    capture('03-checkpoint')
    visible(qa, 'Продолжить', tap=True)
    visible(qa, 'Нитро')
    shell('input', 'keyevent', '3')
    demo = start('demo')
    visible(demo, 'Старт')
    visible(demo, 'Меню', tap=True)
    visible(demo, 'Гараж', tap=True)
    visible(demo, 'Хром', tap=True)
    visible(demo, 'Получить без списания')
    capture('04-demo')
    shell('input', 'keyevent', '4')
    visible(demo, 'Рубин')


if __name__ == '__main__':
    main()
