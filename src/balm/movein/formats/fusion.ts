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
