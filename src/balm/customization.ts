import config from './customization.json'
import type { Actor } from './domain/model'

type Customization = {
  publicBooking: { heading: string; introduction: string } | null
  clientCategory: { label: string; choices: { value: string; label: string }[] } | null
  clientReferenceLabel: string | null
}

export const customization: Customization = config
export const clientReferenceLength = 80
export const clientSearchLength = 161

export function clientReferenceLabel(who: Actor) {
  const reception = who.role === 'reception' && (who.staffKind ?? who.staffRole) === 'reception'
  return who.role === 'owner' || reception ? customization.clientReferenceLabel : null
}

export function clientCategoryLabel(value: string) {
  return customization.clientCategory?.choices.find(choice => choice.value === value)?.label ?? value
}
