import { isIP } from 'node:net'
// Count each destination at entry, even if the syscall later fails. Check
// return records independently and reject unknown or undecodable destinations.
export function count(text) {
  const waiting = new Map()
  const counts = {calls:0,ipv4:0,ipv6:0,foreign:0,unread:0,missing:0,byThread:{}}
  for (const line of text.split('\n').filter(Boolean)) {
    const row = /^(\d+)\s+(.*)$/.exec(line)
    if (!row) { counts.unread++; continue }
    const [,tid,body] = row
    if (/^(--- SIG|\+\+\+ (killed|exited))/.test(body)) continue
    const resumed = /^<\.\.\. (\w+) resumed>/.exec(body)
    const returned = /\s= -?\d+/.test(body)
    if (resumed) {
      if (waiting.get(tid)!==resumed[1]) counts.unread++
      if (!returned) counts.missing++
      waiting.delete(tid)
      continue
    }
    const call = /^(connect|sendto|sendmsg|sendmmsg)\(/.exec(body)
    if (!call) { counts.unread++; continue }
    counts.calls++
    if (body.endsWith('<unfinished ...>')) {
      if (waiting.has(tid)) counts.missing++
      waiting.set(tid,call[1])
    } else if (!returned) counts.missing++
    const families = body.match(/sa_family=AF_INET6?\b/g) ?? []
    const ips = [...body.matchAll(/inet_addr\("([^"]+)"\)|inet_pton\(AF_INET6, "([^"]+)"/g)]
    if (ips.length!==families.length || /sa_family=(?!AF_(?:INET6?|UNIX|NETLINK|UNSPEC)\b)/.test(body) ||
        (!ips.length && !/sa_family=AF_(UNIX|NETLINK|UNSPEC)\b|msg_name=NULL|, NULL, 0\b|sendmmsg\(\d+, \[\],/.test(body))) counts.unread++
    for (const [,v4,v6] of ips) {
      counts.byThread[tid] = (counts.byThread[tid] || 0) + 1
      if (isIP(v4 || '')===4 && v4.startsWith('127.')) counts.ipv4++
      else if (isIP(v6 || '')===6 && (v6==='::1' || v6.startsWith('::ffff:127.'))) counts.ipv6++
      else counts.foreign++
    }
  }
  counts.missing += waiting.size
  return counts
}
