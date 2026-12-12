"""Hash actual running browser executable images once per inode."""
import hashlib
import os
from pathlib import Path
import subprocess
import sys
import time

images = {}
proc = Path('/proc')
home = os.environ['PLAYWRIGHT_BROWSERS_PATH'] + '/'
with subprocess.Popen(['node', 'tests/runtime.mjs', '--owned-clean-start']) as command:
    with open(os.environ['PROOF'] + '/browsers', 'w') as log:
        while command.poll() is None:
            for file in proc.glob('[0-9]*/exe'):
                try:
                    target = os.readlink(file)
                    if not target.startswith(home):
                        continue
                    key = file.stat().st_ino
                    if key not in images:
                        with file.open('rb') as stream:
                            images[key] = hashlib.file_digest(stream, 'sha256').hexdigest()
                        print(file.parent.name, target[len(home):], images[key], file=log, flush=True)
                except (FileNotFoundError, ProcessLookupError, PermissionError):
                    continue
            time.sleep(.1)
    sys.exit(command.returncode)
