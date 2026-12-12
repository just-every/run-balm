// In-process only. Hash the sources V8 actually parsed, including the probe worker.
import { Session } from 'node:inspector'
import { basename } from 'node:path'
import { appendFileSync, readlinkSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { subscribe } from 'node:diagnostics_channel'
const main = basename(process.argv[1] || '')
if (['rer.mjs', 'owner-entry-probe.mjs'].includes(main)) {
  const session = new Session()
  const tid = basename(readlinkSync('/proc/thread-self'))
  session.connect()
  session.on('Debugger.scriptParsed', ({params}) => {
    const file = params.url.split('/node_modules/@runeditrun/rer/').at(-1)
    if (!['global/rer.mjs','bin/rer.mjs','cli/owner-entry-probe.mjs','cli/owner-loopback.mjs'].includes(file)) return
    const inner = params.url.includes('/checkout/node_modules/')
    session.post('Debugger.getScriptSource', {scriptId: params.scriptId}, (err, source) => {
      if (err) throw err
      const sha = createHash('sha256').update(source.scriptSource).digest('hex')
      appendFileSync(process.env.OUT+'/v8', JSON.stringify({inner,file,sha,pid:process.pid,tid})+'\n')
    })
  })
  session.post('Debugger.enable')
  if (main === 'owner-entry-probe.mjs') {
    subscribe('undici:request:headers', ({request,response}) => {
      const exchange = new URL(request.path,request.origin).pathname === '/__dev/key'
      appendFileSync(process.env.OUT+'/checks', ['Probe',tid,request.method,exchange?'exchange':'destination',response.statusCode].join(' ')+'\n')
    })
  }
}
