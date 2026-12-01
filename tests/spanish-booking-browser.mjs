import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'
import { run } from './harness.mjs'
import { clinic } from './clinic.mjs'

const axeSource = await readFile(new URL(import.meta.resolve('axe-core/axe.min.js')), 'utf8')

await run(async h => {
  await h.finishSetup()
  await clinic(h)
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    headless: true,
    args: ['--no-sandbox', '--ignore-certificate-errors'],
  })
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'en-US', viewport: { width: 390, height: 844 } })
    for (const [file, contentType] of [['rer-theme.css', 'text/css'], ['fonts/fonts.css', 'text/css'], ['brand/mark.svg', 'image/svg+xml']]) {
      await context.route('**/' + file, route => route.fulfill({ path: 'public/' + file, contentType }))
    }
    await context.route('**/fonts/**/*.woff2', route => route.fulfill({ path: 'public' + new URL(route.request().url()).pathname, contentType: 'font/woff2' }))
    const page = await context.newPage()
    const checkAccessibility = async label => {
      const checkPage = await context.newPage()
      try {
        await checkPage.setViewportSize({ width: 320, height: 844 })
        const url = new URL(page.url())
        for (const lang of ['en', 'es']) {
          url.searchParams.set('lang', lang)
          assert.equal((await checkPage.goto(url.href)).status(), 200)
          await checkPage.evaluate(axeSource)
          const result = await checkPage.evaluate(async () => {
            const { violations } = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } })
            return {
              fits: document.documentElement.scrollWidth <= innerWidth,
              serious: violations.filter(v => ['serious', 'critical'].includes(v.impact)).map(v => v.id),
            }
          })
          assert.deepEqual(result, { fits: true, serious: [] }, `${label} in ${lang} at 320 px`)
        }
      } finally {
        await checkPage.close()
      }
    }
    await page.goto(h.origin + '/book')

    const tabTo = async control => {
      for (let i = 0; i < 35; i++) {
        if (await control.evaluate(el => el === document.activeElement)) return
        await page.keyboard.press('Tab')
      }
      assert.fail('Tab did not reach ' + control)
    }
    const enter = async control => {
      await tabTo(control)
      const [response] = await Promise.all([page.waitForNavigation(), page.keyboard.press('Enter')])
      return response
    }
    const type = async (label, value) => {
      await tabTo(page.getByLabel(label))
      await page.keyboard.type(value)
    }
    const check = async (label) => {
      await tabTo(page.getByRole('checkbox', { name: label }))
      await page.keyboard.press('Space')
    }

    assert.equal((await enter(page.getByRole('link', { name: 'Español' }))).status(), 200)
    assert.equal(await page.locator('html').getAttribute('lang'), 'es')
    for (const name of ['Servicio', 'Profesional']) {
      await tabTo(page.getByRole('combobox', { name, exact: true }))
      await page.keyboard.press('ArrowDown')
    }
    assert.equal((await enter(page.getByRole('button', { name: 'Mostrar horarios disponibles' }))).status(), 200)
    assert.equal(new URL(page.url()).searchParams.get('lang'), 'es')
    assert.equal((await enter(page.locator('a.slot').first())).status(), 200)
    await checkAccessibility('Booking details')
    await type('Nombre', 'Marisol')
    await type('Apellido', 'Diaz')
    const birth = page.getByLabel('Fecha de nacimiento')
    await tabTo(birth)
    await page.keyboard.type('04021988')
    assert.equal(await birth.inputValue(), '1988-04-02')
    await type('Correo electrónico', 'keyboard@client.example')
    await tabTo(page.getByRole('combobox', { name: '¿Tiene seguro y piensa presentar una reclamación?' }))
    await page.keyboard.press('End')
    await check(/Acepto que Riverside Physio/)
    assert.equal((await enter(page.getByRole('button', { name: 'Reservar esta cita' }))).status(), 200)
    assert.match(new URL(page.url()).pathname, /^\/intake\//)
    assert.equal(new URL(page.url()).searchParams.get('lang'), 'es')
    assert.equal(await page.locator('html').getAttribute('lang'), 'es')
    await checkAccessibility('Private intake')

    const reason = page.getByLabel('¿Cuál es el motivo de su consulta?')
    const submit = page.getByRole('button', { name: 'Enviar mi formulario de admisión' })
    await tabTo(submit)
    await page.keyboard.press('Enter')
    assert.equal(await reason.evaluate(el => el.validationMessage), 'Complete este campo.')
    assert.equal(await reason.evaluate(el => el === document.activeElement), true)
    for (const answer of [' ', 'Dolor al caminar']) {
      await type('¿Cuál es el motivo de su consulta?', answer)
      await type('Nombre y teléfono del contacto de emergencia', 'Ana 312-555-0100')
      await check(/Doy mi consentimiento/)
      await check(/He leído y deseo firmar/)
      await type('Nombre completo de quien firma', 'Marisol Diaz')
      await tabTo(page.getByRole('combobox', { name: 'Firmo en calidad de' }))
      await page.keyboard.press('ArrowDown')
      await type('O escriba su firma', 'Marisol Diaz')
      const response = await enter(submit)
      if (answer === ' ') {
        assert.equal(response.status(), 400)
        const error = page.getByText('Responda todas las preguntas obligatorias.', { exact: true })
        assert.equal(await error.evaluate(el => el === document.activeElement), true)
        assert.equal(await page.locator('html').getAttribute('lang'), 'es')
        assert.equal(new URL(page.url()).searchParams.get('lang'), 'es')
      } else {
        assert.equal(response.status(), 200)
        assert.equal(response.request().redirectedFrom()?.method(), 'POST')
        assert.equal(new URL(page.url()).search, '')
        assert.equal(await page.locator('html').getAttribute('lang'), 'es')
        assert.equal(await page.getByRole('heading', { name: 'Gracias, Marisol' }).count(), 1)
      }
    }
    console.log('PASS PORTAL-005: Spanish keyboard booking and intake, validation and receipt. Bilingual 320 px reflow and axe checks passed.')
  } finally {
    await browser.close()
  }
}, { browserHttps: true })
