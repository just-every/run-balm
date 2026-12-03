import branding from '../branding.json'

// Whether the clinic is in the United States, from what rer setup saved in src/branding.json
// (locale, currency and time zone; no setup question of its own). US-only rules read it: the
// Good Faith Estimate notice, the federal dispute text and the scheduling coverage question.
// Setup assumes locale en-US when none is given, so a US locale alone proves nothing; any
// recorded sign of another country (its locale region, a currency other than USD, a time zone
// outside the US) decides it. A checkout setup never touched keeps the seed's US behaviour.

type Recorded = { locale?: string; currency?: string; timeZone?: string }

const usZone = /^(America\/(New_York|Detroit|Chicago|Denver|Boise|Phoenix|Los_Angeles|Anchorage|Juneau|Sitka|Metlakatla|Yakutat|Nome|Adak|Menominee|Indianapolis|Louisville|Fort_Wayne|Knox_IN|Shiprock|Atka|Puerto_Rico|St_Thomas|Indiana\/\w+|Kentucky\/\w+|North_Dakota\/\w+)|Pacific\/(Honolulu|Guam|Saipan|Pago_Pago)|US\/\w+|EST5EDT|CST6CDT|MST7MDT|PST8PDT)$/
const noPlace = /^(UTC|GMT|Etc\/.*)$/

function localeRegion(locale: string) {
  try { return new Intl.Locale(locale).region } catch { return undefined }
}

export function inUnitedStates(recorded: Recorded) {
  const region = recorded.locale ? localeRegion(recorded.locale) : undefined
  if (region && region !== 'US') return false
  if (recorded.currency && recorded.currency.toUpperCase() !== 'USD') return false
  if (recorded.timeZone && !noPlace.test(recorded.timeZone) && !usZone.test(recorded.timeZone)) return false
  return true
}

export const usClinic = inUnitedStates(branding as Recorded)
