"""Проверка локальных ссылок и команд из всей отслеживаемой Markdown-документации.

Внешние страницы и кабинеты не открываются. Проверяем файл по ссылке, но не
выдаём существование файла за правильность текста или внешнюю модерацию.
"""
import json
import re
import subprocess
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
def tracked(*spec):
    return [ROOT / s.decode() for s in subprocess.check_output(
        ['git', '-C', str(ROOT), 'ls-files', '-z', '--', *spec]
    ).split(b'\0') if s]

pages = tracked('*.md')
scripts = json.loads((ROOT / 'package.json').read_text('utf-8'))['scripts']
documents = links = commands = 0
errors = []
for page in pages:
    body = page.read_text('utf-8')
    documents += 1
    # Ссылки в блоках с примерами не являются навигацией страницы.
    prose = re.sub(r'^(`{3,}|~{3,})[^\n]*\n.*?^\1\s*$', '', body, flags=re.M | re.S)
    for target in re.findall(r'!?\[[^\]\n]+\]\(([^ )]+)\)', prose):
        url = urlsplit(target)
        if url.scheme or url.netloc or not url.path or url.path.startswith('/'):
            continue
        links += 1
        path = (page.parent / unquote(url.path)).resolve()
        if not path.is_relative_to(ROOT) or not path.exists():
            errors.append(f'{page.relative_to(ROOT)}: ссылка {target}')
    for name in re.findall(r'\bnpm run ([\w-]+(?::[\w-]+)*)', body):
        commands += 1
        if name not in scripts:
            errors.append(f'{page.relative_to(ROOT)}: неизвестная команда npm run {name}')
if not pages or not links or not commands or errors:
    raise SystemExit('\n'.join(errors) or 'Пустая область проверки документации')
print(f'DOCS: {documents} Markdown; {links} локальных ссылок; {commands} упоминаний команд npm; OK')
