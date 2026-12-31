"""Rebuild a private working copy of the client. Never writes to the snapshot."""
import base64
import hashlib
import json
from pathlib import Path
import shutil
import tempfile

ROOT = Path(__file__).resolve().parent
SNAPSHOT = ROOT / 'snapshot' if (ROOT / 'snapshot').is_dir() else ROOT
CLIENT = SNAPSHOT / 'client'
PUBLIC = SNAPSHOT / 'public'


def script_hash(page):
    start = page.index(b'<!-- BUYER_LIBRARY -->')
    start = page.index(b'<script>', start) + len(b'<script>')
    script = page[start:page.index(b'</script>', start)]
    return b'sha256-' + base64.b64encode(hashlib.sha256(script).digest())


def build(target):
    if target.exists():
        raise FileExistsError(target)
    original = (PUBLIC / 'index.html').read_bytes()
    order = json.loads((CLIENT / 'order.json').read_text(encoding='utf-8'))
    if any(Path(name).name != name for name in order):
        raise ValueError('unexpected part name')
    assembled = b''.join((CLIENT / name).read_bytes() for name in order)
    old, new = script_hash(original), script_hash(assembled)
    if old not in assembled:
        raise ValueError('missing buyer policy hash')
    assembled = assembled.replace(old, new)
    shutil.copytree(PUBLIC, target)
    (target / 'index.html').write_bytes(assembled)
    headers = target / '_headers'
    if headers.exists():
        headers.write_bytes(headers.read_bytes().replace(old, new))
    return assembled


def verify():
    manifest = json.loads((SNAPSHOT / 'manifest.json').read_text(encoding='utf-8'))
    for path, expected in manifest['files'].items():
        if hashlib.sha256((SNAPSHOT / path).read_bytes()).hexdigest() != expected:
            raise ValueError('changed: ' + path)
    with tempfile.TemporaryDirectory() as temp:
        page = build(Path(temp) / 'public')
        if page != (PUBLIC / 'index.html').read_bytes():
            raise ValueError('HTML round trip failed')
        print('Verified', len(manifest['files']), 'files. HTML SHA-256', hashlib.sha256(page).hexdigest())


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, help='New folder for the rebuilt website')
    args = parser.parse_args()
    if args.output:
        build(args.output)
    else:
        verify()
