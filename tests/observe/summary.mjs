import {count} from './sockets.mjs'
import {existsSync, readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const dir = process.env.OUT + '/'
const read = path => existsSync(dir+path) ? readFileSync(dir+path,'utf8') : ''
const fail = []
const requireProof = (ok,name) => { if (!ok) fail.push(name) }
const phases = {}
for (const phase of ['install','setup','dev','clinic']) {
  const file = phase+'.trace'
  const result = phases[phase] = count(read(file))
  console.log(phase,JSON.stringify(result))
  requireProof(existsSync(dir+file) && !result.unread && !result.missing && !result.foreign &&
    (phase==='install' || result.ipv4 + result.ipv6 > 0),phase)
}
const checks = read('checks'), images = read('images')
console.log(checks,images)
for(const image of ['chrome-headless-shell','MiniBrowser','WPENetworkProcess','WPEWebProcess']) {
  requireProof(images.includes('/'+image+' '),image)
}
const loads = read('v8').trim().split('\n').filter(Boolean).map(line=>JSON.parse(line))
for (const row of loads) {
  assert.equal(row.sha,createHash('sha256').update(readFileSync('../package/'+row.file)).digest('hex'))
  console.log('V8',JSON.stringify(row))
}
for (const file of ['global/rer.mjs','bin/rer.mjs','cli/owner-entry-probe.mjs','cli/owner-loopback.mjs']) {
  requireProof(loads.some(row=>row.inner && row.file===file),file)
}
requireProof(loads.some(row=>!row.inner && row.file==='global/rer.mjs'),'launcher')
const network = images.match(/^network (.*)$/m)?.[1].split(' ') || []
requireProof(network.some(tid=>phases.clinic.byThread[tid]>0),'clinic attribution')
requireProof(loads.some(row=>row.inner && row.file==='cli/owner-entry-probe.mjs' &&
  phases.dev.byThread[row.tid]>0 && checks.includes('Probe '+row.tid+' POST exchange 204')),'probe attribution')
for (const name of ['schedule','patient','invoice','booking','intake']) {
  for (const width of [1440,390]) {
    const path = dir+'shots/OWN-001-'+name+'-'+width+'.png'
    if (!existsSync(path)) { fail.push(name+' '+width); continue }
    const bytes = readFileSync(path)
    assert.equal(bytes.readUInt32BE(16),width)
    assert.equal(bytes.readUInt32BE(20),1000)
    console.log('Viewport',name,width,1000)
  }
}
assert.deepEqual(fail,[])
