"""Регрессии по #9 без сети, реальных приложений и сертификатов."""
import csv
import io
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import publication as pub


def make_zip(entries):
    data = io.BytesIO()
    with zipfile.ZipFile(data, 'w') as archive:
        for name, payload in entries:
            archive.writestr(name, payload)
    return data.getvalue()


class PublicationTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dest = Path(tmp.name) / 'candidate'
        self.config = {'platforms': list(pub.PLATFORMS), 'devices': ['desktop', 'mobile'], 'languages': ['ru']}

    def test_inventory_and_no_overwrite(self):
        pub.init(self.dest, self.config)
        checks = (self.dest / 'checklist.tsv').read_text('utf-8')
        self.assertEqual(len(checks.splitlines()), 65)
        self.assertIn('yandex/ru/mobile/', checks)
        self.assertIn('yandex/ru/desktop/', checks)
        self.assertNotIn('{lang}', checks)
        with self.assertRaises(FileExistsError):
            pub.init(self.dest, self.config)
        with self.assertRaisesRegex(ValueError, 'yandex/build'):
            pub.audit(self.dest, draft=True)
        self.assertEqual((self.dest / 'checklist.tsv').read_text('utf-8'), checks)

    def test_channels(self):
        cfg = dict(self.config, platforms=['yandex'], devices=['mobile'])
        self.assertFalse(any('desktop/' in row[2] for row in pub.rules(cfg)))
        for override in [{'platforms': ['ok']}, {'languages': ['en']}, {'devices': ['tv']}]:
            with self.assertRaises(ValueError):
                list(pub.rules({**cfg, **override}))

    def test_zip_bytes(self):
        valid = [('index.html', '<html>'), ('assets/main.js', 'data')]
        data = make_zip(valid)
        pub.game_zip(data)
        for key in ('../outside', '/absolute', 'folder\\file', '.env', 'x.sqlite', 'server/api.js',
                    'payload.apk', 'assets/MAIN.JS'):
            with self.subTest(key=key), self.assertRaises(ValueError):
                pub.game_zip(make_zip(valid + [(key, 'extra')]))
        with self.assertRaises(ValueError):
            pub.game_zip(make_zip([('dist/index.html', '<html>')]))
        with self.assertRaisesRegex(ValueError, 'CRC'):
            pub.game_zip(data.replace(b'data', b'FAIL'))
        with zipfile.ZipFile(io.BytesIO(data)) as archive, self.assertRaises(ValueError):
            pub.unpackable(archive, 6)

    def test_publication_copy(self):
        pub.cards(self.dest)
        self.assertIn('Яндекс', (self.dest / 'yandex/ru/card.md').read_text('utf-8'))
        rows = list(csv.DictReader(pub.products().splitlines(), delimiter='\t'))
        self.assertEqual(len({(p['channel'], p['mode'], p['id']) for p in rows}), 28)
        self.assertTrue(all(p['amount'] == '0' for p in rows if p['channel'] == 'site'))

    def test_qa_apk_cannot_replace_the_publisher(self):
        with self.assertRaises(ValueError):
            pub.publisher(Path('qa.apk'), '')
        with patch.object(pub, 'run', return_value='Signer #1 certificate SHA-256 digest: ' + '1' * 64):
            with self.assertRaisesRegex(ValueError, 'Сертификат'):
                pub.publisher(Path('release.apk'), '2' * 64)

    def test_gallery_and_signature_regressions(self):
        pub.populate(self.dest)
        with self.assertRaisesRegex(ValueError, 'rustore/build'):
            pub.audit(self.dest)
        frame = self.dest / 'rustore/tablet/01-start.jpg'
        (frame.parent / '02-tracks.jpg').write_bytes(frame.read_bytes())
        with self.assertRaisesRegex(ValueError, 'rustore/tablet'):
            pub.audit(self.dest, draft=True)
        pub.put(self.dest, 'rustore/build/qa.apk', b'QA')
        with self.assertRaisesRegex(ValueError, 'издателя'):
            pub.audit(self.dest, draft=True)


if __name__ == '__main__':
    unittest.main()
