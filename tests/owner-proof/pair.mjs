// Only in an exported CI tree. Keep exact semver package mode and the frozen
// install, resolving one package to the integrity-checked local release build.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const tarball = resolve(process.argv[2])
const integrity = 'sha512-' + createHash('sha512').update(readFileSync(tarball)).digest('base64')
const { name, version } = JSON.parse(readFileSync('../package/package.json'))
assert.equal(name, '@runeditrun/rer')
const manifest = readFileSync('package.json','utf8')
const old = JSON.parse(manifest).devDependencies[name]
assert.match(version, /^\d+\.\d+\.\d+-dev\.g[a-f0-9]+$/)
assert.equal(manifest.split(old).length, 2)
const lock = readFileSync('pnpm-lock.yaml','utf8')
assert.equal(lock.split(old).length, 5)
const paired = lock.replaceAll(old, version)
const marker = "  '" + name + "@" + version + "':\n    resolution: "
const start = paired.indexOf(marker)
assert.ok(start > 0)
const end = paired.indexOf('\n', start + marker.length)
writeFileSync('pnpm-lock.yaml', paired.slice(0, start) + marker +
  '{integrity: ' + integrity + ', tarball: file:' + tarball + '}' + paired.slice(end))
writeFileSync('package.json', manifest.replace(old, version))
console.log('Scratch only', name, old, '=>', version, integrity)
