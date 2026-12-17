"""Доказывает, что выдаваемый издателю ZIP — точная отобранная часть проверенного досье."""
import hashlib
import sys
import tempfile
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import publication as pub

with tempfile.TemporaryDirectory() as work, zipfile.ZipFile(pub.OUT) as dossier, zipfile.ZipFile(pub.UPLOAD) as transfer:
    pub.unpackable(dossier, 200_000_000)
    pub.unpackable(transfer, 200_000_000)
    root = Path(work)
    dossier.extractall(work)
    assert sorted(transfer.namelist()) == sorted(pub.upload_paths(root))
    for name in transfer.namelist():
        assert transfer.read(name) == dossier.read(name), name
    lines = (root / 'files.sha256').read_text('utf-8').splitlines()
    for line in lines:
        fingerprint, name = line.split('  ', 1)
        assert pub.sha((root / name).read_bytes()) == fingerprint, name
    try:
        pub.audit(root)
    except ValueError as exc:
        assert str(exc) == 'Отсутствуют или повторяются: ' + pub.SIGNED, str(exc)
    else:
        raise ValueError('Без подписи издателя строгая проверка не должна пройти')
    # Время выпуска и временная подпись QA не являются игровым содержимым.
    payload = hashlib.sha256()
    for name in sorted(set(dossier.namelist()) - {'release.md', 'files.sha256'}):
        payload.update((name + '\t' + pub.sha(dossier.read(name)) + '\n').encode())
    print('TRANSFER:', len(lines), 'hashes;', len(transfer.namelist()), 'entries; stable dossier', payload.hexdigest())
