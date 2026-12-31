"""Recover the anonymous Enticket static release. Requires Python 3.9+ only."""
import base64
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from urllib.request import Request, build_opener, HTTPRedirectHandler

EXPECTED = '60a744b7bcb438ad79539325aea0f0aea4ca13349985690862b0ebc701fddd60'
HOSTS = ('https://tools.enticket.kr', 'https://enticket-drive.enticketai.workers.dev')
ROOT = Path(__file__).resolve().parent
OUTPUT = ROOT / 'snapshot'


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def fetch(path, expected=None, headers=None):
    # No cookies, credentials or API endpoints. Never execute a downloaded file.
    opener = build_opener(NoRedirect)
    errors = []
    for base in HOSTS:
        try:
            req = Request(base + '/' + path, headers={'Accept-Encoding': 'identity',
                          'Cache-Control': 'no-cache', 'User-Agent': 'Enticket-release-restore/1.0'})
            with opener.open(req, timeout=30) as response:
                data = response.read(32 * 1024 * 1024 + 1)
                if response.status != 200 or not 0 < len(data) <= 32 * 1024 * 1024:
                    raise ValueError('invalid size or status')
                if expected and sha256(data) != expected:
                    raise ValueError('unexpected index SHA-256 ' + sha256(data))
                if path and (response.headers.get_content_type() == 'text/html'
                             or data.lstrip().lower().startswith((b'<!doctype html', b'<html'))):
                    raise ValueError('got fallback HTML')
                if headers is not None:
                    for name in ('Content-Security-Policy','X-Content-Type-Options','Referrer-Policy',
                                 'X-Frame-Options','Strict-Transport-Security','Permissions-Policy'):
                        value = response.headers.get(name)
                        if value and value.isascii() and value.isprintable() and 'nonce-' not in value.lower():
                            headers[name] = value
                return data
        except (OSError, ValueError) as exc:
            errors.append(str(exc))
    raise RuntimeError(path + ' ' + ' | '.join(errors))


def save(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data if isinstance(data, bytes) else data.encode('utf-8'))


def split_buyer(html, dest):
    # Preserve the exact bytes on both sides of each marker. No reformatting.
    start = html.index('<template id="buyerTemplate"')
    library = html.index('<!-- BUYER_LIBRARY -->', start)
    script = html.index('<script>', library) + len('<script>')
    end = html.index('</script>', script)
    code = html[script:end]
    digest = base64.b64encode(hashlib.sha256(code.encode()).digest()).decode()
    if "'sha256-" + digest + "'" not in html[start:library]:
        raise ValueError('buyer script hash does not match its sandbox policy')
    roster = html.index('// This document is destroyed on logout', script, end)
    extract = html.index('// Runs inside the buyer frame.', roster, end)
    resume = html.index("document.getElementById('buyerApp').hidden=false", extract, end)
    css = html.index('<style>', start, library) + len('<style>')
    css_end = html.index('</style>', css, library)
    body = html.index('<div id="buyerLoadError"', css_end, library)
    extract_body = html.index('<section id="extractWork"', body, library)
    body_end = html.index('</main>', extract_body, library)
    slices = [
        ('frame.css', css, css_end), ('buyer-tools.html', body, extract_body),
        ('buyer-extract.html', extract_body, body_end), ('shared.js', script, roster),
        ('buyer-roster.js', roster, extract), ('buyer-extract.js', extract, resume),
        ('frame-end.js', resume, end)
    ]
    layout, offset = [], 0
    for name, left, right in slices:
        if left < offset or right <= left:
            raise ValueError('invalid frame boundary')
        gap = 'part-%02d.txt' % len(layout)
        save(dest / gap, html[offset:left])
        save(dest / name, html[left:right])
        layout += [gap, name]
        offset = right
    save(dest / 'tail.txt', html[offset:])
    layout.append('tail.txt')
    save(dest / 'order.json', json.dumps(layout, indent=2))
    if sha256(b''.join((dest / name).read_bytes() for name in layout)) != EXPECTED:
        raise RuntimeError('byte round trip failed')
    print('Verified buyer template CSP and byte-exact HTML round trip')


def recover(target):
    headers = {}
    index = fetch('', EXPECTED, headers)
    html = index.decode('utf-8')
    save(target / 'public/index.html', index)
    print('Verified index SHA-256', sha256(index))
    if 'Content-Security-Policy' in headers:
        save(target / 'public/_headers', '/*\n' + ''.join(
            '  ' + name + ': ' + value + '\n' for name, value in headers.items()))
    report = {'release': 'de97149', 'index_sha256': EXPECTED,
              'scope': 'public client bundle only', 'unavailable': []}
    try:
        split_buyer(html, target / 'client')
        report['client_roundtrip'] = True
    except ValueError as exc:
        report['client_roundtrip'] = False
        print('Check template boundaries manually:', str(exc))
    paths = set(re.findall(r'\bassets/[A-Za-z0-9_./@+-]+\.(?:woff2?|ttf|otf|js|css|png|webp|jpe?g|svg|ico|txt|json)\b', html, re.I))
    paths.update(('assets/weekly/OFL.txt', 'assets/vendor/sheetjs/xlsx-0.20.3.min.js'))
    # These filenames are combined at runtime with the magazine base URL.
    paths.update('assets/magazine/' + name for name in re.findall(
        r"""['"]((?:Paperlogy|Pretendard)[A-Za-z0-9_-]*\.(?:woff2|txt))['"]""", html))
    for path in sorted(paths):
        if any(part in ('', '.', '..') or part.startswith('.') for part in path.split('/')):
            continue
        try:
            data = fetch(path)
            if path.endswith('.woff2') and not data.startswith(b'wOF2'):
                raise ValueError('invalid font: ' + path)
            if path.endswith('xlsx-0.20.3.min.js'):
                sri = base64.b64encode(hashlib.sha384(data).digest()).decode()
                if 'sha384-' + sri not in html:
                    raise ValueError('SheetJS integrity mismatch')
            save(target / 'public' / path, data)
            print('Saved', path, len(data))
        except RuntimeError as exc:
            report['unavailable'].append(path)
            print('Unavailable', str(exc))
    save(target / 'rebuild.py', (ROOT / 'rebuild.py').read_bytes())
    report['headers_observed'] = list(headers)
    report['files'] = {p.relative_to(target).as_posix(): sha256(p.read_bytes())
                       for p in sorted(target.rglob('*')) if p.is_file()}
    save(target / 'manifest.json', json.dumps(report, indent=2))
    print('Saved', len(report['files']), 'files;', len(report['unavailable']), 'asset requests unavailable')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(dir=ROOT) as folder:
        target = Path(folder) / 'verified'
        recover(target)
        subprocess.run([sys.executable, str(target / 'rebuild.py')], check=True)
        if shutil.which('node'):
            # Validate the complete script including the shared opening guard.
            html = (target / 'public/index.html').read_bytes()
            marker = html.index(b'<!-- BUYER_LIBRARY -->')
            first = html.index(b'<script>', marker) + len(b'<script>')
            last = html.index(b'</script>', first)
            subprocess.run(['node','--check'], input=html[first:last], check=True)
            print('Verified complete buyer script syntax')
        if OUTPUT.exists():
            # Keep the first snapshot intact if production has changed.
            for old in OUTPUT.rglob('*'):
                if old.is_file() and old != OUTPUT / 'manifest.json':
                    new = target / old.relative_to(OUTPUT)
                    if not new.is_file() or new.read_bytes() != old.read_bytes():
                        raise SystemExit('Refusing to replace existing snapshot: ' + old.name)
            shutil.copytree(target, OUTPUT, dirs_exist_ok=True)
        else:
            target.rename(OUTPUT)
    shutil.make_archive(str(ROOT / 'enticket-static-de97149'), 'zip', OUTPUT)
