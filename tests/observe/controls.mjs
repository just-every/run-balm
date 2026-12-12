import assert from 'node:assert/strict'
import { appendFileSync, readFileSync, realpathSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
const record = message => appendFileSync(process.env.OUT + '/checks', message + '\n')
export function frozen(root) {
  const pkg = join(root,'node_modules/@runeditrun/rer')
  assert.ok(realpathSync(pkg).startsWith(root + '/node_modules/'))
  const version = JSON.parse(readFileSync(join(pkg,'package.json'))).version
  assert.equal(version, '0.2.245')
  for (const file of ['pnpm-lock.yaml','package.json']) {
    assert.ok(readFileSync(file).equals(readFileSync(join(root,file))))
  }
  const integrity = 'sha512-' + createHash('sha512').update(readFileSync('../rer.tgz')).digest('base64')
  const lock = readFileSync(join(root,'pnpm-lock.yaml'),'utf8')
  assert.ok(lock.includes("'@runeditrun/rer@0.2.245':\n    resolution: {integrity: " + integrity + "}"))
  execFileSync('diff',['-qr','../package',pkg],{stdio:'pipe'})
  record('Frozen inner package identical to npm ' + version + ' ' + integrity)
}
export async function enter(page, link) {
  const url = new URL(link), ctx = page.context(), origin = url.origin
  assert.equal(url.hostname,'127.0.0.1')
  const data = new URLSearchParams(url.hash.slice(1))
  const key = data.get('rer-dev')
  assert.ok(key)
  const exchange = async href => {
    const posted = page.waitForResponse(r => r.request().method()==='POST' && r.url()===origin+'/__dev/key')
    await page.goto(href)
    const response = await posted
    assert.ok(!new URL(page.url()).hash)
    return response.status()
  }
  data.set('rer-dev', (key[0]==='0'?'1':'0') + key.slice(1))
  url.hash = data.toString()
  assert.equal(await exchange(url.href),404)
  assert.equal((await ctx.cookies()).length,0)
  assert.equal((await ctx.request.get(origin+'/auth/session')).status(),401)
  const foreign = await ctx.request.post(origin+'/__dev/key', {
    data:{key},headers:{origin:'http://127.0.0.2','sec-fetch-site':'cross-site'},maxRedirects:0
  })
  assert.equal(foreign.status(),404)
  assert.equal((await ctx.cookies()).length,0)
  record('Bad key 404, fragment cleared, session 401, foreign origin 404, no cookies')
  await page.goto('about:blank')
  assert.equal(await exchange(link),204)
  await page.getByRole('button',{name:'Set up authenticator',exact:true}).waitFor()
  assert.ok(!new URL(page.url()).hash)
  const cookies = await ctx.cookies(origin)
  assert.ok(cookies.some(c => c.name.startsWith('rer_dev_gate_') && c.httpOnly && c.sameSite==='Lax'))
  const session = cookies.find(c => c.name.startsWith('operator_session_local_'))
  assert.ok(session?.httpOnly)
  const other = await ctx.browser().newContext()
  try {
    await other.addCookies([session])
    assert.equal((await other.request.get(origin+'/auth/session')).status(),401)
  } finally { await other.close() }
  record('Valid exchange 204, fragment cleared, HttpOnly gate and session, no gate 401')
}
export async function replay(context, origin, code) {
  const session = await context.request.get(origin+'/auth/session')
  assert.equal(session.status(),200)
  assert.equal((await session.json()).operator.role,'owner')
  for(const [site,status] of [['http://127.0.0.2',403],[origin,401]]) {
    const check = await context.request.post(origin+'/auth/security/verify',{data:{code},headers:{origin:site},maxRedirects:0})
    assert.equal(check.status(),status)
  }
  record('MFA owner session 200, cross-origin verification 403, consumed code replay 401')
}
export async function ping(page, origin) {
  await page.goto(origin + '/@vite/client')
  const result = await page.evaluate(() => new Promise((resolve,reject) => {
    const ws = new WebSocket(new URL('/',location.href),'vite-ping')
    let opened = false
    const timer = setTimeout(() => reject(Error('WS timeout')),5000)
    ws.onopen = () => { opened = ws.protocol === 'vite-ping' }
    ws.onclose = event => { clearTimeout(timer); resolve(opened && event.code) }
  }))
  assert.equal(result,1000)
  record('Native same-origin WebSocket opened and closed 1000')
}
