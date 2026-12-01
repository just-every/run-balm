#!/usr/bin/env python3
"""Run a Balm command under a Linux child subreaper for container cleanup."""

import ctypes
import os
import signal
import subprocess
import sys


def main(command):
    if sys.platform != 'linux' or not command:
        sys.exit('Usage on Linux: python3 scripts/reap-child-processes.py COMMAND [ARGS...]')

    pr_set_child_subreaper = 36
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.prctl(pr_set_child_subreaper, 1, 0, 0, 0) != 0:
        errno = ctypes.get_errno()
        sys.exit(f'Could not register a child subreaper: {os.strerror(errno)}')

    child = subprocess.Popen(command, start_new_session=True)

    def forward(signum, _frame):
        try:
            os.kill(child.pid, signum)
        except ProcessLookupError:
            pass

    for signum in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(signum, forward)

    while True:
        pid, status = os.waitpid(-1, 0)
        if pid == child.pid:
            child.returncode = os.waitstatus_to_exitcode(status)
            return child.returncode if child.returncode >= 0 else 128 - child.returncode


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
