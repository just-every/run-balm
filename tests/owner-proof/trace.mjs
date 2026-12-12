// Separate accounting, including the browser outside the CLI's original trace.
// Count destinations at entry, never infer safety from the return code.
import { isIP } from 'node:net'

export function measure(text, threads = new Map()) {
  const pending = new Map()
  const totals = {calls:0, v4:0, v6:0, foreign:0, unread:0, missingReturn:0, foreignTids:[]}
  for (const line of text.trim().split('\n').filter(Boolean)) {
    if (/^\d+\s+(--- SIG|\+\+\+ (killed|exited))/.test(line)) continue
    const start = line.match(/^(\d+)\s+(connect|sendto|sendmsg|sendmmsg)\(/)
    const end = line.match(/^(\d+)\s+<\.\.\. (\w+) resumed>/)
    if (end) {
      if (pending.get(end[1]) !== end[2]) totals.unread++
      pending.delete(end[1])
      if (!/\s= -?\d/.test(line)) totals.missingReturn++
      continue
    }
    if (!start) { totals.unread++; continue }
    totals.calls++
    const [, tid, call] = start
    if (line.includes('<unfinished ...>')) {
      if (pending.has(tid)) totals.missingReturn++
      pending.set(tid, call)
    } else if (!/\s= -?\d/.test(line)) totals.missingReturn++
    const families = line.match(/sa_family=AF_INET6?\b/g) ?? []
    const addresses = [...line.matchAll(/inet_addr\("([^"]+)"\)|inet_pton\(AF_INET6, "([^"]+)"/g)]
    if (addresses.length !== families.length || (!families.length &&
        !/sa_family=AF_(UNIX|NETLINK|UNSPEC)\b|msg_name=NULL|, NULL, 0\b|sendmmsg\(\d+, \[\],/.test(line))) totals.unread++
    for (const [, v4, v6] of addresses) {
      threads.set(tid, (threads.get(tid) ?? 0) + 1)
      if (v4 && isIP(v4) === 4 && v4.startsWith('127.')) totals.v4++
      else if (v6 && isIP(v6) === 6 && (v6 === '::1' || v6.startsWith('::ffff:127.'))) totals.v6++
      else { totals.foreign++; totals.foreignTids.push(tid) }
    }
  }
  totals.missingReturn += pending.size
  return totals
}
