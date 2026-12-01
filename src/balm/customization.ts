import config from './customization.json'

type Customization = {
  publicBooking: { heading: string; introduction: string } | null
  clientReferenceLabel: string | null
}

export const customization: Customization = config
export const clientReferenceLength = 80
export const clientSearchLength = 161
