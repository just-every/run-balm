import os, hashlib, subprocess, sys, time
from pathlib import Path

cache = Path(os.environ['PLAYWRIGHT_BROWSERS_PATH'])
hashes, threads = {}, set()
with subprocess.Popen(['node', '../driver/runtime.mjs', '--owned-clean-start']) as process:
    with open(os.environ['OUT'] + '/images', 'w') as images:
        while process.poll() is None:
            for link in Path('/proc').glob('[0-9]*/exe'):
                try:
                    path = link.readlink()
                    if not path.is_relative_to(cache):
                        continue
                    if path.name == 'WPENetworkProcess':
                        threads.update(t.name for t in (link.parent / 'task').iterdir())
                    if path not in hashes:
                        with link.open('rb') as binary:
                            hashes[path] = hashlib.file_digest(binary, 'sha256').hexdigest()
                        print(link.parent.name, path.relative_to(cache), hashes[path], file=images, flush=True)
                except (PermissionError, FileNotFoundError, ProcessLookupError):
                    pass
            time.sleep(.08)
        print('network', *sorted(threads), file=images)
    sys.exit(process.returncode)
