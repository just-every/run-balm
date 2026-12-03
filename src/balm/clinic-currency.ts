import branding from '../branding.json'
import { insist } from './domain/model'

const supportedPaymentCurrency = 'USD'
export const clinicCurrency = (branding as { currency?: string }).currency ?? supportedPaymentCurrency
export const paymentCurrencyBlock = clinicCurrency === supportedPaymentCurrency ? null
  : `Online payment collection is unavailable for ${clinicCurrency}. Balm currently supports USD payments only.`

export function collectionCurrency() {
  insist(!paymentCurrencyBlock, paymentCurrencyBlock ?? '', 409)
  return clinicCurrency.toLowerCase()
}

const displayPrice = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: clinicCurrency,
  currencyDisplay: clinicCurrency === 'USD' ? 'symbol' : 'code',
})

export const servicePrice = (cents: number) => displayPrice.format(cents / 100)
