export type PatientLanguage = 'en' | 'es'

export function patientLanguageChoice(value: unknown): PatientLanguage | undefined {
  return value === 'en' || value === 'es' ? value : undefined
}
