import type { Bundle, BundleFile, Location } from './formats'
import { columnsFor, headerKey } from './formats/columns'
import type { CsvRow } from './formats/reader'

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
    for (const field of columnsFor('jane', 'patients', headers)) {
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
type Match = Location & { status: 'new' | 'imported' | 'undone' | 'existing' | 'ambiguous'; clientIds?: string[] }
type Identity = { id: string; name: string; birthDate: string | null; email: string | null }

function identity(id: string, first: string, last: string, birthDate: string | null, email: string | null): Identity {
  const normalize = (text: string) => text.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ')
  return { id, name: JSON.stringify([normalize(first), normalize(last)]), birthDate, email: email?.trim().toLowerCase() || null }
}

function possibleMatch(a: Identity, b: Identity) {
  const sameBirthDate = a.birthDate !== null && a.birthDate === b.birthDate
  const sameEmail = a.email !== null && a.email === b.email
  // With the same name and no shared identifier to compare, the row still needs review.
  return sameBirthDate || sameEmail || ((!a.birthDate || !b.birthDate) && (!a.email || !b.email))
}

function groupByName(identities: Identity[]) {
  const groups = new Map<string, Identity[]>()
  for (const person of identities) {
    const group = groups.get(person.name)
    if (group) group.push(person)
    else groups.set(person.name, [person])
  }
  return groups
}

export function janePatientMatches(patients: Patient[], clients: { id: string; first_name: string; last_name: string; date_of_birth: string | null; email: string | null }[], previous: { state: string } | undefined, diagnostics: Bundle['diagnostics']): Match[] {
  if (previous) return patients.map(({ file, row }) => ({ file, row, status: previous.state === 'undone' ? 'undone' : 'imported' }))
  const source = patients.map(p => identity(p.id, p.firstName, p.lastName, p.dateOfBirth, p.email))
  const sourceByName = groupByName(source)
  const sourceIdCounts = new Map<string, number>()
  for (const p of source) sourceIdCounts.set(p.id, (sourceIdCounts.get(p.id) ?? 0) + 1)
  const destination = clients.map(c => identity(c.id, c.first_name, c.last_name, c.date_of_birth, c.email))
  const destinationByName = groupByName(destination)
  const destinationIds = new Set(destination.map(c => c.id))

  return patients.map(({ file, row }, index) => {
    const p = source[index]
    const location = { file, row }
    const matches = new Set<string>()
    if (destinationIds.has(p.id)) matches.add(p.id)
    for (const c of destinationByName.get(p.name) ?? []) {
      if (possibleMatch(p, c)) matches.add(c.id)
      if (matches.size >= 5) break
    }
    const ambiguous = matches.size > 1 || (sourceIdCounts.get(p.id) ?? 0) > 1
      || sourceByName.get(p.name)!.some(other => other !== p && possibleMatch(p, other))
    if (ambiguous || matches.size) diagnostics.push({
      ...location, severity: 'error', code: ambiguous ? 'ambiguous_patient_identity' : 'existing_patient',
      message: ambiguous ? 'More than one row or Balm patient could match this identity. Verify the patient number, name, birth date and email before importing.'
        : 'A Balm patient may already match this row. Review the existing patient before importing. Balm will not merge or overwrite the record.',
    })
    return { ...location, status: ambiguous ? 'ambiguous' : matches.size ? 'existing' : 'new', clientIds: [...matches].sort() }
  })
}
