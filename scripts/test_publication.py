"""Регрессии по #10 без сети, реальных приложений и сертификатов."""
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
            # Preserve the archive fixture verbatim on Windows as well as Unix.
            info = zipfile.ZipInfo()
            info.filename = name
            archive.writestr(info, payload)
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

    def test_private_files_before_report_or_upload(self):
        pub.init(self.dest, self.config)
        for out in ('report.tsv', 'files.sha256'):
            pub.put(self.dest, out, 'previous')
        for filename in ['.ENV', '.env.local', 'cert.P12', 'android.PfX', 'backup.JKS',
                         'sign.keystore', 'local.DPAPI', 'credential.key', 'site.pem']:
            name = 'unsorted/deep/' + filename
            with self.subTest(name=name):
                pub.put(self.dest, name, 'fixture')
                with self.assertRaisesRegex(ValueError, 'Недопустимый путь'):
                    pub.audit(self.dest, draft=True)
                for out in ('report.tsv', 'files.sha256'):
                    self.assertEqual((self.dest / out).read_text('utf-8'), 'previous')
                (self.dest / name).unlink()
                with self.assertRaisesRegex(ValueError, 'Недопустимый путь'):
                    pub.game_zip(make_zip([('index.html', '<html>'), (name, 'fixture')]))

    def test_matches_only_real_extensions_and_exact_stems(self):
        for file in ('terms.', 'terms.html', 'terms-old.html', 'terms.html.bak', 'privacy.pdf', 'return.md',
                     'banner.PNG', 'not-banner.jpg', 'screen.JpG', 'screen.png.old', '.hidden.jpg'):
            pub.put(self.dest, 'slot/' + file, 'example')
        pub.put(self.dest, 'slot/empty.jpg', '')
        for stem, suffix in [('terms', 'html'), ('privacy', 'pdf'), ('return', 'md'), ('banner', 'PNG')]:
            self.assertEqual(pub.matches(self.dest, 'slot/' + stem + '.*'),
                             [self.dest / 'slot' / (stem + '.' + suffix)])
        self.assertEqual([p.name for p in pub.matches(self.dest, 'slot/*.{jpg,png}')],
                         ['banner.PNG', 'not-banner.jpg', 'screen.JpG'])

    def test_media_and_separate_publisher_payload(self):
        pub.populate(self.dest)
        media = self.dest / pub.MEDIA
        rows = {r['path']: r for r in csv.DictReader(media.read_text('utf-8').splitlines(), delimiter='\t')}
        self.assertEqual(rows['vk/video/highlight.mp4']['audio'], 'no')
        self.assertEqual(rows['vk/video/promo.mp4']['audio'], 'yes')
        self.assertEqual(rows['rustore/tablet/01-start.jpg']['device'], 'tablet-preview')
        self.assertEqual(rows['yandex/ru/gameplay-9x16.mp4']['device'], 'mobile')
        self.assertEqual(rows['yandex/ru/gameplay-16x9.mp4']['pixels'], '1280x720')
        for name, row in rows.items():
            self.assertEqual(pub.sha((self.dest / name).read_bytes()), row['sha256'])
            self.assertEqual(row['reopened_at'], '-')
        targets = set(pub.upload_paths(self.dest))
        self.assertIn('yandex/build/game.zip', targets)
        self.assertIn('web/build/site.zip', targets)
        self.assertIn('ok/build/ok.zip', targets)
        self.assertIn('rustore/phone/01-start.jpg', targets)
        self.assertTrue(all(not name.startswith(('qa/', 'commerce/', 'brand/', 'sources/',
                                                  'rustore/tablet/', 'web/offline/')) for name in targets))
        self.assertEqual({name for name in targets if name.endswith('.md')},
                         {'copy/ru/facts.md', 'yandex/ru/card.md', 'vk/card.md', 'ok/card.md',
                          'rustore/card.md', 'rustore/faq.md'})
        self.assertFalse(any(p.endswith(('.tsv', '.apk')) for p in targets))
        media.write_text('stale', encoding='utf-8')
        with patch.object(pub, 'film'), self.assertRaisesRegex(ValueError, 'реестр медиа'):
            pub.audit(self.dest, draft=True)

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

    def test_local_signatures_and_downgrade_block_release(self):
        pin = 'a' * 64
        for dn in ('CN=Android Debug, O=Android, C=US', 'CN=NeonRun Local Test Only'):
            output = f'Signer #1 certificate DN: {dn}\nSigner #1 certificate SHA-256 digest: {pin}'
            with patch.object(pub, 'run', return_value=output), self.assertRaisesRegex(ValueError, 'тестовая'):
                pub.publisher(Path('release.apk'), pin)
        pub.check_upgrade(pin, pin.upper(), 10400)
        for previous, code in [(pin, 10401), (pin, 11000), ('b' * 64, 10399), (pin, None), ('', 10100)]:
            with self.assertRaises(ValueError):
                pub.check_upgrade(pin, previous, code)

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
