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
HOME = {'com.google.android.apps.nexuslauncher', 'com.android.launcher3'}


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


def boot_id():
    value = shell('cat', '/proc/sys/kernel/random/boot_id')
    if not re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', value):
        raise RuntimeError('Не удалось определить идентификатор загрузки Android')
    return value


def offline():
    if shell('settings', 'get', 'global', 'airplane_mode_on') != '1':
        raise RuntimeError('Не включился режим полёта')
    # В авиарежиме Android может запомнить, что Wi-Fi оставили включённым.
    # Ждём фактического исчезновения сети по умолчанию, не публикуя список сетей.
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        status = shell('dumpsys', 'connectivity')
        if any(line.strip() == 'Active default network: none' for line in status.splitlines()):
            print('Offline: airplane mode, no default network', flush=True)
            return
        time.sleep(0.5)
    raise RuntimeError('Android сохранил сеть по умолчанию в режиме полёта')


def boot(previous=None):
    hosted_avd()
    adb('wait-for-device', timeout=180)
    for _ in range(120):
        if shell('getprop', 'sys.boot_completed') == '1':
            break
        time.sleep(2)
    else:
        raise TimeoutError('Android не запустился')
    owned()
    current = boot_id()
    if current == previous:
        raise RuntimeError('Android остался на прежней загрузке')
    print('Boot ID:', current, flush=True)
    # Отдельный AVD без пароля. Снять только экран блокировки, не системные
    # диалоги: ANR должен остаться видимым и завершить проверку ошибкой.
    shell('wm', 'dismiss-keyguard')
    shell('cmd', 'connectivity', 'airplane-mode', 'enable')
    shell('cmd', 'wifi', 'set-wifi-enabled', 'disabled')
    offline()
    foreground(HOME, 'system-after-reboot' if previous else 'system-cold-boot', package_manager=True)
    return current


def start(variant):
    if variant not in ('qa', 'demo'):
        raise ValueError(variant)
    owned()
    package = PACKAGE + '.' + variant
    adb('install', '-r', str(OUT / ('NeonRun-' + variant + '.apk')))
    print('Launch', package, shell('am', 'start', '-W', '-n', package + '/' + PACKAGE + '.MainActivity'), flush=True)
    foreground({package}, 'start-' + variant, package)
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


def window_lines():
    return [line.strip() for line in shell('dumpsys', 'window').splitlines()
            if 'mCurrentFocus=' in line or 'mFocusedApp=' in line]


def window_owner(lines):
    current = next((line for line in lines if line.startswith('mCurrentFocus=')), '')
    anr = re.search(r'Application Not Responding: ([\w.]+)', current)
    owner = re.search(r'\bu\d+\s+([\w.]+)/', current)
    return (owner.group(1) if owner else None), (anr.group(1) if anr else None)


def resumed():
    raw = shell('dumpsys', 'activity', 'activities')
    # Не подменяем текущий фокус mFocusedApp: Android сохраняет там имя
    # игры под системным диалогом. Переход окон должен успеть согласоваться.
    match = re.search(r'(?m)^\s*topResumedActivity\s*[:=].*?\bu\d+\s+([\w.]+)/', raw)
    return match.group(1) if match else None


def current_focus(stage, package=None):
    owner, anr = window_owner(window_lines())
    if anr:
        diagnose(package, stage)
        raise RuntimeError('ANR Android (' + anr + '), этап: ' + stage)
    return owner


def package_ready():
    try:
        return shell('pm', 'path', 'android').startswith('package:')
    except subprocess.CalledProcessError:
        return False


def foreground(expected, stage, package=None, package_manager=False):
    last = None
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        owner = current_focus(stage, package)
        if owner in expected and resumed() == owner and (not package_manager or package_ready()):
            if owner == last:
                print(stage, 'foreground:', owner, flush=True)
                return
            last = owner
        else:
            last = None
        time.sleep(0.5)
    diagnose(package, stage)
    raise RuntimeError('Нет устойчивого фокуса Android: ' + stage)


def diagnose(package, name):
    # Только наш одноразовый AVD, даже если игра не загрузилась.
    owned()
    capture(name)
    focus = window_lines()
    print('Window:', focus, 'expected:', package, flush=True)
    (SCREEN / (name + '-window.txt')).write_text('\n'.join(focus), encoding='utf-8')
    xml = dump()
    if xml:
        (SCREEN / (name + '.xml')).write_bytes(xml)
    # При системном сбое во время старта игры ещё нет; общий буфер не читаем.
    if package is None:
        return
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


def control(output, package, text):
    start = output.find(b'<hierarchy')
    end = output.find(b'</hierarchy>')
    if start < 0 or end < 0:
        return None
    try:
        tree = ET.fromstring(output[start:end + len(b'</hierarchy>')])
    except ET.ParseError:
        return None
    for node in tree.iter('node'):
        if node.get('package') != package or node.get('enabled') != 'true':
            continue
        label = (node.get('text', '') + ' ' + node.get('content-desc', '')).strip().casefold()
        bounds = re.fullmatch(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]', node.get('bounds', ''))
        if label.startswith(text.casefold()) and bounds:
            a, b, c, d = map(int, bounds.groups())
            if c > a and d > b:
                return a, b, c, d
    return None


def visible(package, text, tap=False):
    for _ in range(8):
        time.sleep(0.5)
        stage = 'wrong-focus'
        if current_focus(stage, package) != package:
            continue
        bounds = control(dump(), package, text)
        if not bounds:
            continue
        if resumed() != package or current_focus(stage, package) != package:
            continue
        if tap:
            a, b, c, d = bounds
            shell('input', 'tap', str((a+c)//2), str((b+d)//2))
        print('OK', text, flush=True)
        return
    diagnose(package, 'failed')
    raise AssertionError('Нет элемента: ' + text)


def live_readings(package):
    # Отдельный самотест без Activity. Он только читает доступные показатели QA,
    # не ждёт неподвижного кадра и не выставляет сам заряд, координаты или прогресс.
    if package != PACKAGE + '.qa':
        raise ValueError('Измерения только для QA-клиента')
    owned()
    if resumed() != package or current_focus('nitro-read', package) != package:
        raise AssertionError('Нет фокуса QA-игры перед чтением')
    output = adb('shell', 'am', 'instrument', '-w', '-r',
                 'ru.yuliagrozovenko.neonprobe/.RacingReadings', timeout=10).decode()
    m = re.search(r'(?m)^INSTRUMENTATION_RESULT: neonReading=(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)\s*$', output)
    if not m or not re.search(r'(?m)^INSTRUMENTATION_CODE: -1\s*$', output):
        raise AssertionError('Не получены живые показания доступности гонки')
    energy, distance, a, b, c, d = map(int, m.groups())
    if not (0 <= energy <= 100 and distance > 0 and c > a and d > b):
        raise AssertionError('Недостоверные показания гонки')
    if resumed() != package or current_focus('nitro-read-done', package) != package:
        raise AssertionError('Фокус изменился во время чтения')
    return energy, distance, (a, b, c, d)


def boost_after_resume(package):
    energy, distance, (a, b, c, d) = live_readings(package)
    if energy < 15:
        raise AssertionError('Недостаточно исходного заряда для проверки')
    x, y = str((a+c)//2), str((b+d)//2)
    if resumed() != package or current_focus('nitro-hold', package) != package:
        raise AssertionError('Фокус потерян перед удержанием нитро')
    shell('input', 'swipe', x, y, x, y, '1200')
    after, remaining, _ = live_readings(package)
    if not (after < energy and remaining < distance):
        raise AssertionError(f'Нет совместного расхода заряда и движения: {(energy,distance)} → {(after,remaining)}')
    msg = f'Нитро после перезагрузки: заряд {energy} → {after}%, до финиша {distance} → {remaining} м'
    print(msg, flush=True)
    (SCREEN / 'nitro-after-reboot.txt').write_text(msg + '\n', encoding='utf-8')


def main():
    SCREEN.mkdir(exist_ok=True)
    initial = boot()
    qa = start('qa')
    owned()
    adb('install', '-t', str(OUT.parent / 'android-test-tools/neon-probe.apk'))
    time.sleep(2)
    diagnose(qa, '00-launch')
    visible(qa, 'Старт')
    capture('01-splash')
    visible(qa, 'Старт', tap=True)
    live_readings(qa)
    capture('02-race')
    shell('input', 'keyevent', '4')
    visible(qa, 'Продолжить')
    visible(qa, 'Гараж', tap=True)
    visible(qa, 'Рубин')
    shell('input', 'keyevent', '4')
    visible(qa, 'Продолжить', tap=True)
    live_readings(qa)
    shell('input', 'keyevent', '3')
    time.sleep(3)
    owned()
    shell('am', 'force-stop', qa)
    adb('reboot')
    adb('wait-for-disconnect', timeout=30)
    boot(previous=initial)
    qa = start('qa')
    offline()
    visible(qa, 'Продолжить')
    capture('03-checkpoint')
    visible(qa, 'Продолжить', tap=True)
    boost_after_resume(qa)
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
