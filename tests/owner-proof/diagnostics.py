"""Emit only known error classes, stack positions and status, never raw output."""
from pathlib import Path
import os
import re

text = (Path(os.environ['PROOF']) / 'output').read_text(errors='replace')
labels = [
    'TypeError', 'SyntaxError', 'Error:', 'RangeError', 'AssertionError', 'TimeoutError',
    'fetch failed', 'failed to fetch', 'Cannot read properties of undefined', 'is not a function',
    'cannot be invoked without', 'invalid URL', 'failed to load', 'not defined',
    'invalid argument', 'invalid value', 'not a constructor', 'not supported',
    'missing', 'not found', 'permission denied', 'disk', 'spawn', 'failed to start',
    'ECONNREFUSED', 'ECONNRESET', 'EADDRINUSE', 'EACCES', 'EINVAL', 'ENOENT',
    'EAGAIN', 'ENOSPC', 'EMFILE', 'SIGABRT', 'SIGKILL', 'SIGTERM', 'unhandled',
    'startup', 'build', 'Vite', 'wrangler', 'workerd', 'Miniflare', 'WebKit',
    'Playwright', 'browserType.launch', 'page.goto', 'locator.click', 'navigation',
    'session', 'closed', 'exit code', 'dev server', 'owner entry', 'internal error',
    'not ready', 'did not become ready', 'unavailable', 'timed out', 'failed',
]
for line in text.splitlines()[-85:]:
    info = [word for word in labels if word.lower() in line.lower()]
    info.extend(re.findall(r'\b(?:ERR_[A-Z_]+|[A-Za-z0-9._-]{1,48}\.[cm]?[jt]s:\d+:\d+|HTTP \d{3}|exit code \d+|status \d{3})\b', line))
    if info:
        print('Stage:', *info)
