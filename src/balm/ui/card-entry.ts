import type { PatientLanguage } from '../patient-language'
import { publicText } from './public-language'
import { h, hidden } from './shared'

/** Consent is separate from intake and never bundled with treatment consent. */
export function cardEntryPanel(data: any, action: string, portal = false, language: PatientLanguage = 'en') {
  if (!data || data.block) return ''
  const t = publicText(language)
  const card = data.card
  return `<section id="payment-card" class="panel card"><h2>${t('Card on file', 'Tarjeta guardada')}</h2><p>${card
    ? t(`${h(card.brand)} ending ${h(card.last4)} is saved.`, `Guardamos su tarjeta ${h(card.brand)} que termina en ${h(card.last4)}.`)
    : t('Save a card for copays and visit balances.', 'Guarde una tarjeta para pagar copagos y saldos pendientes.')}</p><details${card ? '' : ' open'}><summary>${card
    ? t('Replace saved card', 'Reemplazar tarjeta guardada')
    : t('Save a payment card', 'Guardar una tarjeta')}</summary><form method="post" action="${h(action)}">${portal ? hidden('name', 'payment.card') : ''}<label class="check"><input type="checkbox" name="consent" value="on" required><span lang="en">${h(data.consent)}</span></label><p>${t('Enter your card in Stripe’s secure hosted fields on the next screen.', 'En la siguiente pantalla, ingrese los datos de su tarjeta en el formulario seguro de Stripe.')}</p><button type="submit">${t('Continue to Stripe', 'Continuar a Stripe')}</button></form></details></section>`
}
