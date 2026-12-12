// Add observations to a private copy of the driver only. The product, source
// archive, frozen install and existing socket assertions remain unchanged.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
let body = readFileSync('tests/runtime.mjs', 'utf8')
function splice(before, after) {
  assert.equal(body.split(before).length, 2)
  body = body.replace(before, () => after)
}
splice('let child, browser', `let child, browser
  const inspect = await import('./controls.mjs')
  const save = async phase => (await import('node:fs/promises')).copyFile(trace, join(process.env.OUT, phase + '.trace'))`)
splice('assert.equal(installCode,', `await save('install')
    assert.equal(installCode,`)
splice("child = traced(['setup',", `inspect.frozen(checkout)
    child = traced(['setup',`)
splice('if(setupCode !== 0) {', `await save('setup')
    if(setupCode !== 0) {`)
splice('browser = await webkit.launch({ headless: true })', `browser = await webkit.launch({ headless: true,
      executablePath: join(process.env.DRIVER, 'clinic.sh'),
      env: { ...process.env, ENGINE: webkit.executablePath() } })`)
splice('await page.goto(open)', `await inspect.enter(page, open)`)
splice('.fill(authenticatorCode(authenticatorSecret))', '.fill(usedCode)')
splice("await page.locator('[name=code]')", `const usedCode = authenticatorCode(authenticatorSecret)
    await page.locator('[name=code]')`)
splice("await page.locator('input[name=confirm]')", `await inspect.replay(context, origin, usedCode)
    await page.locator('input[name=confirm]')`)
splice('assert.ok(browserRequests.length>0)', `await inspect.ping(page, origin)
    assert.ok(browserRequests.length>0)`)
splice('const devConnections=', `await save('dev')
    const devConnections=`)
writeFileSync(join(process.env.DRIVER, 'runtime.mjs'), body)
