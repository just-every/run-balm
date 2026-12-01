import config from './customization.json'
import type { Actor } from './domain/model'

type Customization = {
  publicBooking: { heading: string; introduction: string } | null
  clientReferenceLabel: string | null
}

export const customization: Customization = config
export const clientReferenceLength = 80
export const clientSearchLength = 161

export function clientReferenceLabel(who: Actor) {
  const reception = who.role === 'reception' && (who.staffKind ?? who.staffRole) === 'reception'
  return who.role === 'owner' || reception ? customization.clientReferenceLabel : null
}
