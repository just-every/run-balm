import { ImportError } from '../errors.ts'

// Ensora Fusion's New Insights → Patients report lets the clinic select and
// reorder these fields before downloading the CSV.
// https://experience.ensorahealth.com/insights-102/patient-report-7097
export const fusionPatientColumns = [
  { key: 'firstName', names: ['Patient First Name'], required: true },
  { key: 'lastName', names: ['Patient Last Name'], required: true },
  { key: 'sourceId', names: ['Medical Record'] },
  { key: 'dateOfBirth', names: ['Patient Birthdate'] },
  { key: 'payer', names: ['Primary Payer'] },
  { key: 'memberId', names: ['Primary Insured ID'] },
]

/** Decode losslessly so the reviewed UTF-8 CSV can be downloaded from its journal. */
export async function fusionPatientCsv(file: File) {
  if (!/\.csv$/i.test(file.name)) throw new ImportError('invalid_fusion_report', 422, 'Download the Patients report as a CSV from Ensora Fusion.')
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer())
  } catch {
    throw new ImportError('invalid_fusion_encoding', 422, 'Upload the Patients report as a UTF-8 CSV.')
  }
}
