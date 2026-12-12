import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { measure } from './trace.mjs'

const directory = process.env.PROOF + '/'
const read = file => existsSync(directory + file) ? readFileSync(directory + file, 'utf8') : ''
const issues = []
const attempts = {}
for (const name of ['install','setup','dev','clinic']) {
  attempts[name] = new Map()
  const counts = measure(read(name + '.trace'), attempts[name])
  console.log(name, JSON.stringify(counts))
  if (counts.foreign || counts.unread || (!counts.v4 && !counts.v6 && name !== 'install') ||
      !existsSync(directory + name + '.trace')) issues.push(name)
}
console.log(read('controls'))
const browsers = read('browsers')
console.log(browsers)
if (!/chrome-headless-shell/.test(browsers) || !/MiniBrowser/.test(browsers) ||
    !/\/WPENetworkProcess /.test(browsers) || !/\/WPEWebProcess /.test(browsers)) issues.push('browser images')
const loads = read('loads')
console.log(loads)
for (const [side, file] of [['launcher','global/rer.mjs'],['inner','global/rer.mjs'],['inner','bin/rer.mjs'],
  ['inner','cli/owner-entry-probe.mjs'],['inner','cli/owner-loopback.mjs']]) {
  const hash = createHash('sha256').update(readFileSync('../base/' + file)).digest('hex')
  if (!loads.includes([side, file, hash].join(' '))) issues.push(side + ' ' + file)
}
// Require positive IP activity attributable to both the forwarding worker
// and the actual Linux WebKit network process, beyond the CLI-wide control.
const probes = [...loads.matchAll(/^inner cli\/owner-entry-probe\.mjs \w+ \d+ (\d+) /gm)].map(m => m[1])
const network = browsers.match(/^Network threads (.+)$/m)?.[1].split(' ') ?? []
for (const [phase, threads] of [['dev', probes], ['clinic', network]]) {
  const active = [...attempts[phase]].filter(([tid]) => threads.includes(tid))
  console.log('Attributed', phase, JSON.stringify(Object.fromEntries(active)))
  if (!active.length) issues.push(phase + ' activity')
}
const shots = directory + 'screens'
if (existsSync(shots)) {
  for (const file of readdirSync(shots)) {
    const png = readFileSync(shots + '/' + file)
    console.log(file, png.readUInt32BE(16), png.readUInt32BE(20))
  }
  if (readdirSync(shots).length !== 10) issues.push('screen count')
} else issues.push('screens')
assert.deepEqual(issues, [])
