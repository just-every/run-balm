import values from './customization.json'

type Customization = {
  publicBooking: { heading: string; introduction: string } | null
  clientCategory: { label: string; choices: { value: string; label: string }[] } | null
}

export const customization: Customization = values

export function clientCategoryLabel(value: string) {
  return customization.clientCategory?.choices.find(choice => choice.value === value)?.label ?? value
}
