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
    print('Launch', package, shell('am', 'start', '-W', '-n', package + '/' + PACKAGE + '.MainActivity'), flush=True)
    return package


def capture(name):
    (SCREEN / (name + '.png')).write_bytes(adb('exec-out', 'screencap', '-p'))


def dump():
    # Каждый раз отдельное имя: при ошибке не подхватим устаревшие координаты.
    path = '/sdcard/neon-' + str(time.monotonic_ns()) + '.xml'
    try:
        result = adb('shell', 'uiautomator', 'dump', path)
        print('uiautomator rc=0:', result.decode(errors='replace').strip()[:300], flush=True)
        return adb('exec-out', 'cat', path)
    except subprocess.CalledProcessError as error:
        print('UI dump/read rc=', error.returncode, (error.output or b'')[:300], flush=True)
        return b''


def diagnose(package, name):
    # Только наш одноразовый AVD, даже если игра не загрузилась.
    owned()
    capture(name)
    focus = [line.strip() for line in shell('dumpsys', 'window').splitlines()
             if 'mCurrentFocus=' in line or 'mFocusedApp=' in line]
    print('Window:', focus, 'expected:', package, flush=True)
    (SCREEN / (name + '-window.txt')).write_text('\n'.join(focus), encoding='utf-8')
    xml = dump()
    if xml:
        (SCREEN / (name + '.xml')).write_bytes(xml)
    # Не выгружаем общий буфер устройства: только ошибки процесса игры.
    try:
        pid = shell('pidof', '-s', package)
    except subprocess.CalledProcessError:
        print('App process not running:', package, flush=True)
        return
    if pid.isdigit():
        try:
            lines = shell('logcat', '-d', '-v', 'brief', '--pid=' + pid, '-t', '100',
                          'AndroidRuntime:E', 'chromium:W', 'WebViewFactory:W', '*:S')
        except subprocess.CalledProcessError:
            print('App log unavailable', flush=True)
            return
        lines = re.sub(r'(?i)https?://\S+|(?:token|secret|password|authorization)\s*[:=].*',
                       '[redacted]', lines)[:6000]
        (SCREEN / (name + '-runtime.txt')).write_text(lines, encoding='utf-8')
        print('App diagnostics:', lines, flush=True)


def visible(package, text, tap=False):
    for _ in range(8):
        time.sleep(0.5)
        output = dump()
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
    diagnose(package, 'failed')
    raise AssertionError('Нет элемента: ' + text)


def main():
    boot()
    SCREEN.mkdir(exist_ok=True)
    qa = start('qa')
    time.sleep(2)
    diagnose(qa, '00-launch')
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
