"""Run a foreground command in a Linux container whose PID 1 leaves zombies."""

import ctypes
import os
import signal
import subprocess
import sys


def main():
    if sys.platform != "linux" or len(sys.argv) < 2:
        sys.exit("Usage on Linux: python3 scripts/run-with-reaper.py COMMAND [ARG ...]")

    libc = ctypes.CDLL(None, use_errno=True)
    pr_set_child_subreaper = 36
    if libc.prctl(pr_set_child_subreaper, 1, 0, 0, 0) != 0:
        raise OSError(ctypes.get_errno(), "Could not become a child subreaper")

    child = subprocess.Popen(sys.argv[1:])

    def forward(signum, _frame):
        child.send_signal(signum)

    for signum in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(signum, forward)

    while True:
        pid, status = os.wait()
        if pid == child.pid:
            child.returncode = os.waitstatus_to_exitcode(status)
            return child.returncode if child.returncode >= 0 else 128 - child.returncode


if __name__ == "__main__":
    sys.exit(main())
