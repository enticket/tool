"""Stage the client in a new folder outside the repository. No deployment or network calls."""
from pathlib import Path
import base64
import hashlib
import os
import re
import shutil
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'recovery'))
import rebuild


def host_script(page):
    marker = b'<script>\n// Use an opaque origin.'
    assert page.count(marker) == 1
    start = page.index(marker) + len(b'<script>')
    return page[start:page.index(b'</script>', start)]


def host_hash(script):
    return b'sha256-' + base64.b64encode(hashlib.sha256(script).digest())


def build(target, number):
    # Only a business number cleared for use in a browser bundle may be supplied.
    digits = re.sub(r'[\s().-]', '', number)
    if not re.fullmatch(r'0[1-9]\d{7,9}', digits):
        raise ValueError('Set ENTICKET_DESK_PHONE to a valid public desk phone')
    if target.resolve().is_relative_to(HERE.parent):
        raise ValueError('Output must be outside the source repository')
    rebuild.verify()
    original = rebuild.CLIENT
    try:
        with tempfile.TemporaryDirectory() as tmp:
            rebuild.CLIENT = Path(tmp) / 'client'
            shutil.copytree(original, rebuild.CLIENT)
            for name in ('buyer-tools.html','buyer-roster.js','buyer-extract.js','buyer-extract.html','frame.css'):
                data = (HERE / 'client' / name).read_bytes()
                if name == 'buyer-roster.js':
                    if data.count(b'__ENTICKET_DESK_PHONE__') != 1:
                        raise ValueError('Expected one desk phone setting')
                    data = data.replace(b'__ENTICKET_DESK_PHONE__', digits.encode('ascii'))
                (rebuild.CLIENT / name).write_bytes(data)
            page = rebuild.build(target)
    finally:
        rebuild.CLIENT = original
    original_page = (rebuild.PUBLIC / 'index.html').read_bytes()
    tag = b'<template id="buyerTemplate">'
    assert original_page.split(tag)[0] == page.split(tag)[0]
    assert original_page.split(tag)[1].split(b'</script></template>',1)[1] == page.split(tag)[1].split(b'</script></template>',1)[1]
    assert rebuild.script_hash(page) in page.split(b'<!-- BUYER_LIBRARY -->',1)[0]
    assert rebuild.script_hash(page) in (target / '_headers').read_bytes()
    assert b'__ENTICKET_DESK_PHONE__' not in page
    # Only the buyer host needs to receive drops outside the sandbox.
    before = host_script(page)
    handler = (HERE / 'client/buyer-page-drop.js').read_bytes()
    assert b'</script' not in handler.lower()
    anchor = b'  // The opaque frame has its own viewport'
    cleanup = b'function destroy(){'
    assert before.count(anchor) == before.count(cleanup) == 1
    after = before.replace(anchor, handler + anchor).replace(cleanup, cleanup + b'resetDrop();')
    page = page.replace(before, after)
    assert host_script(page) == after
    headers = target / '_headers'
    policy = headers.read_bytes()
    assert policy.count(host_hash(before)) == 1
    headers.write_bytes(policy.replace(host_hash(before), host_hash(after)))
    (target / 'index.html').write_bytes(page)
    return page


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('Usage: python3 onsite/build.py NEW_OUTPUT_DIRECTORY')
    build(Path(sys.argv[1]), os.environ.get('ENTICKET_DESK_PHONE',''))
