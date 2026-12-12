// Observe executed source via the inspector in rer processes only. Do not
// install loader hooks in the app's compiler or any of its subprocesses.
import { Session } from 'node:inspector'
import { createHash } from 'node:crypto'
import { appendFileSync, readlinkSync } from 'node:fs'
import { subscribe } from 'node:diagnostics_channel'
import { threadId } from 'node:worker_threads'
import { basename } from 'node:path'

const entry = basename(process.argv[1] ?? '')
if (entry === 'rer.mjs' || entry === 'owner-entry-probe.mjs') {
  const tid = basename(readlinkSync('/proc/thread-self'))
  const session = new Session()
  session.connect()
  session.on('Debugger.scriptParsed', ({params:{url, scriptId}}) => {
    const match = /\/node_modules\/@runeditrun\/rer\/((?:global|bin)\/rer\.mjs|cli\/owner-(?:entry-probe|loopback)\.mjs)$/.exec(url)
    if (!match) return
    const which = url.includes('/checkout/node_modules/') ? 'inner' : 'launcher'
    session.post('Debugger.getScriptSource', {scriptId}, (error, result) => {
      if (error) throw error
      const digest = createHash('sha256').update(result.scriptSource).digest('hex')
      appendFileSync(process.env.PROOF + '/loads',
        [which, match[1], digest, process.pid, tid, threadId].join(' ') + '\n')
    })
  })
  session.post('Debugger.enable')
  if (entry === 'owner-entry-probe.mjs') {
    const note = value => appendFileSync(process.env.PROOF + '/controls', 'Readiness HTTP ' + value + '\n')
    subscribe('undici:request:headers', ({request,response}) => {
      note([tid, request.method, new URL(request.path, request.origin).pathname === '/__dev/key' ? 'exchange' : 'destination', response.statusCode].join(' '))
    })
    subscribe('undici:request:error', () => note('request failed'))
  }
}
