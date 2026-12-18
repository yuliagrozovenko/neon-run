"""Защитные условия CI проверяются без доступа к устройству и без вызовов adb."""
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import emulator


BOOT_ID = b'12345678-1000-4000-abcd-000000000001'
NEW_BOOT_ID = b'12345678-1000-4000-abcd-000000000002'
FOCUS = b'mCurrentFocus=Window{abcdef0 u0 qa/.MainActivity}'
RESUMED = b'topResumedActivity=ActivityRecord{abcdef0 u0 qa/.MainActivity t9}'
NO_NETWORK = b'Active default network: none'
GAME_NODE = b'<hierarchy><node package="qa" text="Tap" enabled="true" bounds="[40,40][80,80]"/></hierarchy>'


class GuardTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        home = Path(temp.name) / 'neon-avd.azAB3456'
        home.mkdir()
        self.name = 'neon-7-2-azAB3456'
        env = patch.dict(os.environ, GITHUB_ACTIONS='true', RUNNER_ENVIRONMENT='github-hosted',
                         RUNNER_TEMP=temp.name, ANDROID_AVD_HOME=str(home), NEON_AVD=self.name,
                         GITHUB_RUN_ID='7', GITHUB_RUN_ATTEMPT='2', ANDROID_SERIAL=emulator.SERIAL)
        env.start()
        self.addCleanup(env.stop)
        adb = patch.object(emulator.subprocess, 'check_output')
        self.adb = adb.start()
        self.addCleanup(adb.stop)

    def test_guard_before_adb(self):
        for key in ['RUNNER_ENVIRONMENT', 'GITHUB_ACTIONS', 'NEON_AVD', 'ANDROID_SERIAL']:
            with patch.dict(os.environ, {key: 'other'}):
                with self.assertRaises(RuntimeError):
                    emulator.boot()
        self.adb.assert_not_called()

    def test_foreign_avd_and_non_qemu_stop_before_settings(self):
        for name in ['other', self.name]:
            self.adb.reset_mock()
            self.adb.side_effect = [b'', b'1', name.encode() + b'\nOK', b'0', b'0']
            with self.assertRaises(RuntimeError):
                emulator.boot()
            for call in self.adb.call_args_list:
                command = call.args[0]
                self.assertEqual(command[:3], ['adb', '-s', emulator.SERIAL])
                self.assertIn(command[3:5], [['wait-for-device'], ['shell', 'getprop'], ['emu', 'avd']])

    def test_airplane_mode_mandatory(self):
        self.adb.side_effect = [b'', b'1', self.name.encode()+b'\nOK', b'1', BOOT_ID, b'', b'', b'', b'0']
        with self.assertRaisesRegex(RuntimeError, 'режим полёта'):
            emulator.boot()

    def test_airplane_with_wifi_default_is_not_offline(self):
        self.adb.side_effect = [b'1', b'Active default network: 102']
        with patch.object(emulator.time, 'monotonic', side_effect=[0, 1, 21]), \
                patch.object(emulator.time, 'sleep'):
            with self.assertRaisesRegex(RuntimeError, 'сохранил сеть'):
                emulator.offline()

    def test_reboot_rejects_reconnected_previous_boot_before_any_changes(self):
        prefix = [b'', b'1', self.name.encode()+b'\nOK', b'1']
        self.adb.side_effect = prefix + [BOOT_ID]
        with self.assertRaisesRegex(RuntimeError, 'прежней загрузке'):
            emulator.boot(previous=BOOT_ID.decode())
        self.assertEqual(self.adb.call_args.args[0][-2:], ['cat', '/proc/sys/kernel/random/boot_id'])

    def test_reboot_accepts_new_id_with_stable_launcher_and_package_manager(self):
        home = 'com.google.android.apps.nexuslauncher'
        win = f'mCurrentFocus=Window{{abc u0 {home}/.NexusLauncherActivity}}'.encode()
        top = f'topResumedActivity=ActivityRecord{{abc u0 {home}/.NexusLauncherActivity t1}}'.encode()
        prefix = [b'', b'1', self.name.encode()+b'\nOK', b'1', NEW_BOOT_ID, b'', b'', b'', b'1', NO_NETWORK]
        queue = [win, top, b"Can't find service: package"] + [win, top, b'package:/system/framework/framework-res.apk']*2
        self.adb.side_effect = prefix + queue
        with patch.object(emulator.time, 'sleep'):
            self.assertEqual(emulator.boot(previous=BOOT_ID.decode()), NEW_BOOT_ID.decode())
        self.assertEqual(self.adb.call_count, len(prefix) + len(queue))

    def test_only_exact_package_and_current_focus_can_receive_tap(self):
        self.adb.side_effect = [FOCUS, b'dumped to: file',
            GAME_NODE.replace(b'<hierarchy>', b'<hierarchy><node package="other" text="Tap" enabled="true" bounds="[1,1][3,3]"/>'),
            RESUMED, FOCUS, b'']
        with patch.object(emulator.time, 'sleep'):
            emulator.visible('qa', 'Tap', True)
        self.assertEqual(self.adb.call_args.args[0][-4:], ['input', 'tap', '60', '60'])

    def test_no_tap_when_foreground_changes_after_dump(self):
        self.adb.side_effect = [FOCUS, b'dumped to: file', GAME_NODE, RESUMED, b'mCurrentFocus=null'] + [b'mCurrentFocus=null']*7
        with patch.object(emulator.time, 'sleep'), patch.object(emulator, 'diagnose') as evidence:
            with self.assertRaisesRegex(AssertionError, 'Нет элемента: Tap'):
                emulator.visible('qa', 'Tap', True)
        evidence.assert_called_once_with('qa', 'failed')
        self.assertFalse(any('tap' in call.args[0] for call in self.adb.call_args_list))

    def test_after_real_reboot_reinstall_must_resume_then_show_nitro(self):
        qa = 'ru.yuliagrozovenko.neonrun.qa'
        demo = 'ru.yuliagrozovenko.neonrun.demo'
        events = []
        with patch.object(emulator, 'SCREEN', Path(os.environ['RUNNER_TEMP']) / 'smoke'), \
                patch.object(emulator, 'owned'), patch.object(emulator.time, 'sleep'), \
                patch.object(emulator, 'boot', side_effect=lambda **kw: events.append(('boot', kw)) or 'first'), \
                patch.object(emulator, 'adb', side_effect=lambda *a, **_: events.append(a)), \
                patch.object(emulator, 'offline', side_effect=lambda: events.append(('offline',))), \
                patch.object(emulator, 'start', side_effect=lambda mode: events.append(('install/start', mode)) or
                             {'qa': qa, 'demo': demo}[mode]), \
                patch.object(emulator, 'visible', side_effect=lambda *a, **kw: events.append((a, kw))), \
                patch.object(emulator, 'live_readings', side_effect=lambda p: events.append(('live', p))), \
                patch.object(emulator, 'boost_after_resume', side_effect=lambda p: events.append(('boost', p))), \
                patch.object(emulator, 'capture'), patch.object(emulator, 'diagnose'), \
                patch.object(emulator, 'shell', side_effect=lambda *a: events.append(a)):
            emulator.main()
        after_stop = events[events.index(('am', 'force-stop', qa)):]
        self.assertEqual(after_stop[:8], [
            ('am', 'force-stop', qa), ('reboot',), ('wait-for-disconnect',), ('boot', {'previous': 'first'}),
            ('install/start', 'qa'), ('offline',), ((qa, 'Продолжить'), {}),
            ((qa, 'Продолжить'), {'tap': True}),
        ])
        self.assertEqual(after_stop[8], ('boost', qa))
        self.assertIn(('install/start', 'demo'), after_stop)

    def test_live_nitro_requires_game_focus_valid_result_and_real_bounds(self):
        qa = emulator.PACKAGE + '.qa'
        dump = b'INSTRUMENTATION_RESULT: neonReading=65,1100,40,40,80,80\nINSTRUMENTATION_CODE: -1\n'
        with patch.object(emulator, 'owned'), patch.object(emulator, 'resumed', return_value=qa), \
                patch.object(emulator, 'current_focus', return_value=qa), \
                patch.object(emulator, 'adb', return_value=dump) as adb:
            self.assertEqual(emulator.live_readings(qa), (65,1100,(40,40,80,80)))
            for invalid in [b'', dump.replace(b'65,', b'112,'), dump.replace(b'-1', b'0'),
                            dump.replace(b',80,80', b',30,30'), dump.replace(b',1100,', b',0,')]:
                adb.return_value = invalid
                with self.assertRaises(AssertionError):
                    emulator.live_readings(qa)
            adb.reset_mock()
            with self.assertRaises(ValueError):
                emulator.live_readings('other')
            with patch.object(emulator, 'resumed', return_value='other'), self.assertRaises(AssertionError):
                emulator.live_readings(qa)
            adb.assert_not_called()

    def test_boost_requires_discharge_and_progress(self):
        qa = emulator.PACKAGE + '.qa'
        bounds = (40,40,80,80)
        with patch.object(emulator, 'resumed', return_value=qa), \
                patch.object(emulator, 'current_focus', return_value=qa), \
                patch.object(emulator, 'shell') as shell:
            for energy, distance in [(65, 900), (40, 1000)]:
                with patch.object(emulator, 'live_readings', side_effect=[(65,1000,bounds),(energy,distance,bounds)]):
                    with self.assertRaisesRegex(AssertionError, 'расхода заряда'):
                        emulator.boost_after_resume(qa)
                shell.assert_called_with('input','swipe','60','60','60','60','1200')

    def test_two_system_anrs_do_not_count_as_game_foreground(self):
        for app in ('com.android.systemui', 'com.google.android.apps.nexuslauncher', 'qa'):
            self.adb.reset_mock()
            self.adb.side_effect = [f'mCurrentFocus=Window{{aaa u0 Application Not Responding: {app}}}\n'
                                    'mFocusedApp=ActivityRecord{bbb u0 qa/.MainActivity t9}'.encode()]
            with patch.object(emulator.time, 'sleep'), patch.object(emulator, 'diagnose') as evidence:
                with self.assertRaisesRegex(RuntimeError, 'ANR Android.*' + app):
                    emulator.visible('qa', 'Tap', True)
            evidence.assert_called_once_with('qa', 'wrong-focus')
            self.assertEqual(self.adb.call_count, 1)

    def test_fresh_enabled_nonempty_accessibility_control_required(self):
        self.assertEqual(emulator.control(GAME_NODE, 'qa', 'Tap'), (40, 40, 80, 80))
        for value in (GAME_NODE.replace(b'"true"', b'"false"'),
                      GAME_NODE.replace(b'[80,80]', b'[40,40]'),
                      GAME_NODE.replace(b'/>', b'>'), b'', GAME_NODE.replace(b'Tap', b'Skip')):
            self.assertIsNone(emulator.control(value, 'qa', 'Tap'))


if __name__ == '__main__':
    unittest.main()
