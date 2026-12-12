#!/bin/bash
set -eu
exec strace -f --seccomp-bpf -qq -s 0 -e trace=connect,sendto,sendmsg,sendmmsg -o "$PROOF/clinic.trace" "$WEBKIT" "$@"
