"""Verify downloaded OCBro v1.10.1 files with Python 3.9+ (no network)."""
from pathlib import Path
import hashlib, sys, zipfile
def sha256(stream):
    acc = hashlib.sha256()
    for part in iter(lambda: stream.read(1024*1024), b''):
        acc.update(part)
    return acc.hexdigest()
def verify(stream, wanted):
    actual = sha256(stream)
    if actual != wanted:
        raise SystemExit('SHA-256 mismatch. Do not execute: '+actual)
    print('MATCH', actual)
def main():
    sums = Path(__file__).with_name('SHA256SUMS').read_text().splitlines()
    items = {name: digest for digest, name in (row.split() for row in sums)}
    if len(sys.argv) < 2:
        raise SystemExit('Usage: python security/verify.py <EXE or ZIP> [...]')
    for name in sys.argv[1:]:
        path = Path(name)
        if path.name not in items:
            raise SystemExit('Expected original file name from SHA256SUMS.')
        with path.open('rb') as f:
            verify(f, items[path.name])
        if path.suffix.lower() == '.zip':
            with zipfile.ZipFile(path) as archive:
                exe = 'OCBro-Gaming-Optimizer-v1.10.1.exe'
                if archive.namelist() != [exe]:
                    raise SystemExit('Unexpected archive contents.')
                with archive.open(exe) as f:
                    verify(f, items[exe])
if __name__ == '__main__':
    main()
