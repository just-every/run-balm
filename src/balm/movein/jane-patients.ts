import type { Bundle, BundleFile, Location } from './formats'
import { headerKey, layouts } from './formats/columns'
import type { CsvRow } from './formats/reader'
import { identityText } from './targets'

export const janePatientFields = {
  firstName: 'First name', lastName: 'Last name', fullName: 'Full name',
  sourceId: 'Jane patient number', dateOfBirth: 'Birth date', email: 'Email', phone: 'Phone',
}
export type JanePatientField = keyof typeof janePatientFields
export type JaneColumns = Partial<Record<JanePatientField, number>>
const fields = Object.keys(janePatientFields) as JanePatientField[]

export function janePatientMapping(bundle: Bundle, file: BundleFile, rows: CsvRow[], submitted: unknown) {
  const headers = (rows[0]?.cells ?? []).map((name, index) => name.trim() || `Unnamed column ${index + 1}`)
  const recordCount = rows.slice(1).filter(row => row.cells.some(cell => cell.trim())).length
  const mapping: JaneColumns = {}
  const issues: string[] = []
  if (!headers.length || !recordCount) issues.push('The patient list needs a header row and at least one patient.')
  if (submitted === undefined) {
    for (const field of layouts.patients) {
      const indexes = headers.flatMap((name, index) => field.names.some(alias => headerKey(alias) === headerKey(name)) ? [index] : [])
      if (Object.hasOwn(janePatientFields, field.key) && indexes.length === 1) mapping[field.key as JanePatientField] = indexes[0]
    }
    if (mapping.firstName !== undefined && mapping.lastName !== undefined) delete mapping.fullName
    else if (mapping.fullName !== undefined) { delete mapping.firstName; delete mapping.lastName }
  } else if (!submitted || typeof submitted !== 'object' || Array.isArray(submitted)) {
    issues.push('Choose columns from the uploaded patient list.')
  } else {
    for (const [field, index] of Object.entries(submitted)) {
      if (!Object.hasOwn(janePatientFields, field) || !Number.isInteger(index) || index < 0 || index >= headers.length) {
        issues.push('Choose valid columns from the uploaded patient list.')
        break
      }
      mapping[field as JanePatientField] = index
    }
    if (new Set(Object.values(mapping)).size !== Object.keys(mapping).length) issues.push('Use each source column for at most one field.')
    const splitName = mapping.firstName !== undefined && mapping.lastName !== undefined
    const fullName = mapping.fullName !== undefined && mapping.firstName === undefined && mapping.lastName === undefined
    if (!(splitName && mapping.fullName === undefined) && !fullName) issues.push('Map both first and last name, or map a single full-name column.')
    if (mapping.sourceId === undefined && mapping.dateOfBirth === undefined && mapping.email === undefined) issues.push('Map a Jane patient number, birth date or email to identify patients.')
  }
  for (const message of issues) bundle.diagnostics.push({ severity: 'error', code: 'jane_patient_mapping', file: file.name, message })
  // Canonical field order keeps the same selections bound to the same review.
  const columns = Object.fromEntries(fields.flatMap(field => mapping[field] === undefined ? [] : [[field, mapping[field]]])) as JaneColumns
  return { headers, columns, recordCount, reviewed: submitted !== undefined && !issues.length }
}

type Patient = Bundle['patients'][number] & { id: string }
type Client = { id: string; first_name: string; last_name: string; date_of_birth: string | null; email: string | null }
type Match = Location & { status: 'new' | 'imported' | 'undone' | 'existing' | 'ambiguous'; clientIds?: string[] }

function identityKeys(first: string, last: string, dob: string | null, email: string | null) {
  return [identityText(first, last, dob), ...(email ? [JSON.stringify([first.trim().toLowerCase(), last.trim().toLowerCase(), email.trim().toLowerCase()])] : [])]
}

export function janePatientMatches(patients: Patient[], clients: Client[], previous: { state: string } | undefined, diagnostics: Bundle['diagnostics']): Match[] {
  const source = new Map<string, number>(), destination = new Map<string, Set<string>>()
  const keys = (p: Patient) => [...identityKeys(p.firstName, p.lastName, p.dateOfBirth, p.email), p.id]
  for (const p of patients) for (const key of keys(p)) source.set(key, (source.get(key) ?? 0) + 1)
  for (const c of clients) {
    for (const key of [...identityKeys(c.first_name, c.last_name, c.date_of_birth, c.email), c.id]) {
      const found = destination.get(key) ?? new Set()
      found.add(c.id)
      destination.set(key, found)
    }
  }
  return patients.map(p => {
    const location = { file: p.file, row: p.row }
    if (previous) return { ...location, status: previous.state === 'undone' ? 'undone' : 'imported' }
    const matches = new Set(keys(p).flatMap(key => [...(destination.get(key) ?? [])]))
    const ambiguous = matches.size > 1 || keys(p).some(key => (source.get(key) ?? 0) > 1)
    if (ambiguous || matches.size) diagnostics.push({
      ...location, severity: 'error', code: ambiguous ? 'ambiguous_patient_identity' : 'existing_patient',
      message: ambiguous ? 'More than one row or Balm patient could match this identity. Verify the patient number, name, birth date and email before importing.'
        : 'A Balm patient may already match this row. Review the existing patient before importing. Balm will not merge or overwrite the record.',
    })
    return { ...location, status: ambiguous ? 'ambiguous' : matches.size ? 'existing' : 'new', clientIds: [...matches].sort() }
  })
}
