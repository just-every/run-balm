import assert from 'node:assert/strict'
import { appendFileSync } from 'node:fs'

export function mark(message) {
  appendFileSync(process.env.PROOF + '/controls', message + '\n')
}
const exchange = page => page.waitForResponse(r =>
  new URL(r.url()).pathname === '/__dev/key' && r.request().method() === 'POST', {timeout: 15000})

export async function owner(page, open) {
  const context = page.context(), url = new URL(open)
  assert.equal(url.hostname, '127.0.0.1')
  const invalid = new URL(open)
  const fields = new URLSearchParams(invalid.hash.slice(1))
  const key = fields.get('rer-dev')
  assert.ok(key)
  fields.set('rer-dev', (key[0] === 'a' ? 'b' : 'a') + key.slice(1))
  invalid.hash = fields.toString()
  const [bad] = await Promise.all([exchange(page), page.goto(invalid.href)])
  assert.equal(bad.status(), 404)
  assert.ok(!new URL(page.url()).hash)
  assert.equal((await context.cookies()).length, 0)
  assert.equal((await context.request.get(url.origin + '/auth/session')).status(), 401)
  mark('Invalid entry 404, fragment cleared, zero cookies, session 401')
  const denied = await context.request.post(url.origin + '/__dev/key', {
    headers: { origin: 'http://127.0.0.2', 'sec-fetch-site': 'cross-site' }, data: { key },
  })
  assert.equal(denied.status(), 404)
  assert.equal((await context.cookies()).length, 0)
  mark('Cross-site key exchange 404, zero cookies')
  await page.goto('about:blank')
  const [ok] = await Promise.all([exchange(page), page.goto(open)])
  assert.equal(ok.status(), 204)
  await page.getByRole('button', {name:'Set up authenticator',exact:true}).waitFor({timeout:15000})
  assert.ok(!new URL(page.url()).hash)
  const cookies = await context.cookies(url.origin)
  const gate = cookies.find(c => c.name.startsWith('rer_dev_gate_'))
  const session = cookies.find(c => c.name.startsWith('operator_session_local_'))
  assert.ok(gate?.httpOnly && session?.httpOnly && gate.sameSite === 'Lax')
  const isolated = await context.browser().newContext()
  try {
    await isolated.addCookies([session])
    assert.equal((await isolated.request.get(url.origin + '/auth/session')).status(), 401)
  } finally { await isolated.close() }
  mark('Owner exchange 204, fragment cleared, HTTP-only gate and session, session alone 401')
}

export async function authenticated(context, origin, code) {
  const session = await context.request.get(origin + '/auth/session')
  assert.equal(session.status(), 200)
  assert.equal((await session.json()).operator.role, 'owner')
  const verify = from => context.request.post(origin + '/auth/security/verify', {
    headers: {origin: from}, data: {code}, maxRedirects: 0,
  })
  assert.equal((await verify('http://127.0.0.2')).status(), 403)
  assert.equal((await verify(origin)).status(), 401)
  mark('Authenticated owner session 200, cross-origin verify 403, consumed MFA code replay 401')
}

export async function websocket(page, origin) {
  // Vite's own ping handshake closes immediately with normal status.
  await page.goto(origin + '/@vite/client')
  const status = await page.evaluate(() => new Promise((resolve, reject) => {
    const socket = new WebSocket(new URL('/', location.href), 'vite-ping')
    const timer = setTimeout(() => reject(Error('No ping reply')), 5000)
    let opened = false
    socket.onopen = () => { opened = socket.protocol === 'vite-ping' }
    socket.onclose = event => { clearTimeout(timer); resolve(opened && event.code) }
  }))
  assert.equal(status, 1000)
  mark('Native same-origin WebSocket opened, vite-ping closed 1000')
}
