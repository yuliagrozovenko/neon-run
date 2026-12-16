"""Защитные условия CI проверяются без доступа к устройству и без вызовов adb."""
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import emulator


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
        self.adb.side_effect = [b'', b'1', self.name.encode()+b'\nOK', b'1', b'', b'', b'0']
        with self.assertRaisesRegex(RuntimeError, 'режим полёта'):
            emulator.boot()

    def test_only_exact_package_can_receive_tap(self):
        self.adb.side_effect = [b'dumped to: file',
            b'<hierarchy><node package="other" text="Tap" bounds="[1,1][3,3]"/>'
            b'<node package="qa" text="Tap" bounds="[40,40][80,80]"/></hierarchy>', b'']
        with patch.object(emulator.time, 'sleep'):
            emulator.visible('qa', 'Tap', True)
        self.assertEqual(self.adb.call_args.args[0][-4:], ['input', 'tap', '60', '60'])


if __name__ == '__main__':
    unittest.main()
