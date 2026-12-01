import { overflow } from '../scheduling/capacity'
import { normalizeBundle } from './formats.ts'
import { ImportError } from './errors.ts'
import { sha256, rows, one } from '../domain/model.ts'
import { identityText } from './targets.ts'
import { planAuthorizationCarry } from './authorization-carry'
import { planClaimCarry } from './claim-carry.ts'
import { mappingReport } from './mapping-report.ts'
import { janePatientMatches } from './jane-patients.ts'

export type Totals = { patients: number; appointmentsByMonth: Record<string, number>; balancesByPatient: Record<string, number>; documents: number; insurance: number; invoices: number; authorizations: number; claims: number }
export type BundlePlan = Awaited<ReturnType<typeof planBundle>>
export const targetId = async (provider: string, kind: string, source: string) => 'movein-' + await sha256(JSON.stringify([provider, kind, source]))
export const isError = (d: { severity: string }) => d.severity.toLowerCase() === 'error'

function totals(bundle: ReturnType<typeof normalizeBundle>, appointments = bundle.appointments, timeZone = 'UTC', source = false): Totals {
  const appointmentsByMonth: Record<string, number> = {}, balancesByPatient: Record<string, number> = {}
  for (const a of appointments) { const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit' }).formatToParts(new Date(a.startAt)); const month = parts.find(p => p.type === 'year')!.value + '-' + parts.find(p => p.type === 'month')!.value; appointmentsByMonth[month] = (appointmentsByMonth[month] ?? 0) + 1 }
  for (const b of bundle.balances) balancesByPatient[b.patientId] = (balancesByPatient[b.patientId] ?? 0) + b.cents
  const agingPatients = new Set(bundle.balances.map(b => b.patientId)), claimBalances = new Map<string, number>()
  for (const c of bundle.carriedClaims) claimBalances.set(c.patientId, (claimBalances.get(c.patientId) ?? 0) + c.balanceCents)
  for (const [patient, cents] of claimBalances) if (!source || !agingPatients.has(patient)) balancesByPatient[patient] = cents
  const patientFiles = new Set(bundle.files.filter(f => f.kind === 'patients').map(f => f.name))
  const rejectedPatients = source ? bundle.unmappedRows.filter(r => patientFiles.has(r.file)).length : 0
  const omittedFusionInsurance = source && bundle.provider === 'fusion'
    ? bundle.diagnostics.filter(d => d.code === 'incomplete_insurance').length : 0
  const insurance = bundle.insurance.length + new Set(bundle.carriedAuthorizations.map(a => a.policySourceId)).size + omittedFusionInsurance
  return { patients: source && bundle.janePatientList ? bundle.janePatientList.recordCount : bundle.patients.length + rejectedPatients, appointmentsByMonth, balancesByPatient, documents: bundle.notes.length, insurance, invoices: bundle.carriedInvoices.length + (source ? bundle.inventory.filter(r => r.kind === 'invoices').length : 0), authorizations: bundle.carriedAuthorizations.length + (source ? bundle.inventory.filter(r => r.kind === 'authorizations').length : 0), claims: bundle.carriedClaims.length + (source ? bundle.inventory.filter(r => r.kind === 'claims').length : 0) }
}

function compare(source: Totals, planned: Totals) {
  const mismatches: { metric: string; source: number; planned: number }[] = []
  for (const metric of ['patients', 'documents', 'insurance', 'invoices', 'authorizations', 'claims'] as const) if (source[metric] !== planned[metric]) mismatches.push({ metric, source: source[metric], planned: planned[metric] })
  for (const metric of ['appointmentsByMonth', 'balancesByPatient'] as const) {
    for (const key of new Set([...Object.keys(source[metric]), ...Object.keys(planned[metric])])) {
      const a = source[metric][key] ?? 0, b = planned[metric][key] ?? 0
      if (a !== b) mismatches.push({ metric: metric + ':' + key, source: a, planned: b })
    }
  }
  return mismatches
}

function expectedTotals(input: unknown, actual: Totals): Totals {
  if (input === undefined) return actual
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ImportError('invalid_expected_totals', 400)
  const values = input as Record<string, unknown>
  const counts: Partial<Totals> = {}
  for (const field of ['patients', 'documents', 'insurance', 'invoices', 'authorizations', 'claims'] as const) {
    if (values[field] === undefined) continue
    if (!Number.isSafeInteger(values[field]) || Number(values[field]) < 0) throw new ImportError('invalid_expected_totals', 400)
    counts[field] = Number(values[field])
  }
  for (const field of ['appointmentsByMonth', 'balancesByPatient']) {
    const record = values[field]
    if (record === undefined) continue
    if (!record || typeof record !== 'object' || Array.isArray(record) || Object.entries(record).some(([key, value]) => !key || !Number.isSafeInteger(value) || (field === 'appointmentsByMonth' && Number(value) < 0))) throw new ImportError('invalid_expected_totals', 400)
  }
  return { ...actual, ...counts, appointmentsByMonth: values.appointmentsByMonth === undefined ? actual.appointmentsByMonth : { ...actual.appointmentsByMonth, ...values.appointmentsByMonth as Record<string, number> }, balancesByPatient: values.balancesByPatient === undefined ? actual.balancesByPatient : { ...actual.balancesByPatient, ...values.balancesByPatient as Record<string, number> } }
}

/** Fingerprint binds exact source records, mapping and the owner's control totals. */
export async function planBundle(db: D1Database, input: Record<string, unknown>) {
  if (typeof input.provider !== 'string' || !Array.isArray(input.files) || input.files.some(f => !f || typeof f !== 'object' || typeof f.name !== 'string' || typeof f.kind !== 'string' || typeof f.csv !== 'string')) throw new ImportError('invalid_bundle', 400)
  const settings = await one(db, 'SELECT time_zone,version FROM bm_settings WHERE id=1')
  const bundle = normalizeBundle(input, settings!.time_zone as string), diagnostics = [...bundle.diagnostics]
  const diagnostic = (code: string, message: string, error = false, location = { file: '', row: undefined as number | undefined }) => diagnostics.push({ severity: error ? 'error' : 'warning', code, message, ...location })
  const practitionerId = typeof input.practitionerId === 'string' ? input.practitionerId : ''
  const serviceId = typeof input.serviceId === 'string' ? input.serviceId : ''
  const timeZone = settings!.time_zone as string
  const source = expectedTotals(input.expectedTotals, totals(bundle, bundle.appointments, timeZone, true))
  const sourcePayload = JSON.stringify({ bundle, practitionerId, serviceId }, (key, value) => ['inventory', 'carriedInvoices', 'carriedClaims', 'carriedAuthorizations'].includes(key) && Array.isArray(value) && !value.length ? undefined : value)
  const sourceJson = sourcePayload.length > 200_000 ? JSON.stringify({ version: 2, sha256: await sha256(sourcePayload) }) : sourcePayload
  const previous = await rows<{ id: string; state: string }>(db, 'SELECT id,state FROM bm_movein_jobs WHERE source_json=?', sourceJson)
  const patientEpoch = bundle.janePatientList?.reviewed
    ? (await one(db, 'SELECT version FROM bm_retention_epoch WHERE id=1'))!.version
    : undefined
  const [clients, erased, staff, services] = await Promise.all([
    rows<{ id: string; first_name: string; last_name: string; date_of_birth: string | null; email: string | null }>(db, 'SELECT id,first_name,last_name,date_of_birth,email FROM bm_clients' + (patientEpoch === undefined ? '' : ' WHERE erased_at IS NULL ORDER BY id')), rows(db, 'SELECT identity_hash FROM bm_erasure_journal'),
    rows(db, "SELECT id,version,capacity FROM bm_staff WHERE active=1 AND role='practitioner' AND erased_at IS NULL AND id=?", practitionerId),
    rows(db, 'SELECT id,version,capacity FROM bm_services WHERE active=1 AND id=?', serviceId),
  ])
  const patients = await Promise.all(bundle.patients.map(async p => ({ ...p, id: await targetId(bundle.provider, 'patient', p.sourceId), identityHash: await sha256(identityText(p.firstName, p.lastName, p.dateOfBirth)) })))
  const ownIds = new Set(patients.map(p => p.id))
  const otherClients = clients.filter(c => !previous.length || !ownIds.has(c.id))
  const existingIds = new Set(otherClients.map(c => c.id))
  const identities = new Set(otherClients.map(c => identityText(c.first_name, c.last_name, c.date_of_birth)))
  const erasedIdentities = new Set(erased.map(e => e.identity_hash))
  const patientMatches = bundle.janePatientList?.reviewed ? janePatientMatches(patients, clients, previous[0], diagnostics) : undefined
  const bundleIdentities = new Set<string>()
  for (const p of patients) {
    const location = { file: p.file, row: p.row }
    if (!patientMatches && bundleIdentities.has(p.identityHash)) diagnostic('duplicate_patient_identity', `${p.firstName} ${p.lastName} (${p.file}, row ${p.row}) has the same name and birth date as another row. Resolve the identity before importing.`, true, location)
    bundleIdentities.add(p.identityHash)
    if (!patientMatches && (existingIds.has(p.id) || identities.has(identityText(p.firstName, p.lastName, p.dateOfBirth)))) diagnostic('existing_patient', `${p.firstName} ${p.lastName} (${p.file}, row ${p.row}) matches a patient already in Balm by source ID or by name and birth date. Review the existing record before importing.`, true, location)
    if (erasedIdentities.has(p.identityHash)) diagnostic('erased_patient', `${p.firstName} ${p.lastName} (${p.file}, row ${p.row}) was previously erased.`, true, location)
  }
  if (bundle.appointments.length && (!staff.length || !services.length)) diagnostic('appointment_mapping_required', 'Map an active practitioner and service to import appointments. Unmapped appointments will be omitted.')
  const mapped = !!staff.length && !!services.length
  const appointments = mapped ? await Promise.all(bundle.appointments.map(async a => ({ ...a, id: await targetId(bundle.provider, 'appointment', a.sourceId) }))) : []
  const planned = totals(bundle, appointments, timeZone)
  const ordered = appointments.filter(a => a.status === 'booked').sort((a, b) => a.startAt.localeCompare(b.startAt))
  // SCHED-010: visits land as the source booked them; only overlap beyond the mapped
  // practitioner's and service's capacity is named, never refused.
  const capacity = mapped ? Math.min(Number(staff[0].capacity), Number(services[0].capacity)) : 1
  const placed: { id: string; start_at: string; end_at: string; capacity: number; visit: typeof ordered[number] }[] = []
  for (const a of ordered) {
    const clash = overflow(placed, capacity, a.startAt, a.endAt) as (typeof placed)[number] | null
    if (clash) diagnostic('imported_overlap', `Visits in ${clash.visit.file}, row ${clash.visit.row}, and ${a.file}, row ${a.row} overlap beyond the practitioner’s capacity of ${capacity}. Both are kept; check the assigned practitioner.`)
    placed.push({ id: a.id, start_at: a.startAt, end_at: a.endAt, capacity, visit: a })
  }
  const mismatches = compare(source, planned)
  const claimPatients = new Set(bundle.carriedClaims.map(c => c.patientId)), agingPatients = new Set(bundle.balances.map(b => b.patientId))
  for (const patientId of claimPatients) if (!agingPatients.has(patientId)) diagnostic('claim_aging_required', 'Upload the independent source aging balance for each patient with carried claims.', true)
  const carriedClaims = await planClaimCarry(db, bundle, patients, previous[0]?.id, diagnostics)
  if (bundle.carriedClaims.length) for (const mismatch of mismatches.filter(m => m.metric.startsWith('balancesByPatient:') && claimPatients.has(m.metric.slice('balancesByPatient:'.length)))) diagnostic('claim_balance_mismatch', 'Carried claim balances must match the source aging exactly; this difference cannot be accepted.', true)
  const invoiceBalances = new Map<string, number>()
  for (const invoice of bundle.carriedInvoices) invoiceBalances.set(invoice.patientId, (invoiceBalances.get(invoice.patientId) ?? 0) + invoice.balanceCents)
  for (const [patientId, cents] of invoiceBalances) {
    const aging = bundle.balances.find(b => b.patientId === patientId)
    if (!aging) diagnostic('invoice_aging_required', 'Upload independent net source aging for every patient with carried invoices.', true)
    else if (aging.cents !== cents || source.balancesByPatient[patientId] !== cents) diagnostic('invoice_balance_mismatch', 'Carried invoice balances must match independent net aging and the source control exactly; reconcile credits and missing invoices before cutover.', true)
  }
  const authorizationCarry = await planAuthorizationCarry(db, bundle, patients, diagnostics, timeZone)
  const fingerprint = await sha256(JSON.stringify({ version: 1, bundle, practitionerId, serviceId, expectedTotals: source, timeZone, ...(authorizationCarry.authorizations.length ? { authorizationMappings: authorizationCarry.mappings } : {}), ...(carriedClaims.length ? { claimPayers: carriedClaims.map(c => [c.payerId, c.payerVersion]) } : {}) }))
  const migrationReport = mappingReport(bundle, diagnostics, source, planned, mismatches, mapped)
  const mappingDigest = await sha256(JSON.stringify({ fingerprint, migrationReport }))
  const preparation = await one(db, "SELECT actor_email,actor_role FROM bm_audit WHERE action='movein.mapping_prepared' AND subject_id=? AND detail=? ORDER BY sequence DESC LIMIT 1", fingerprint, mappingDigest)
  const requiresAcceptance = mismatches.length > 0 || diagnostics.some(d => !isError(d)) || bundle.unmappedColumns.length > 0 || bundle.unmappedRows.length > 0
  return { bundle, sourceJson, sourcePayload, timeZone, settingsVersion: settings!.version, patientEpoch, provider: bundle.provider, fingerprint, patients, janePatientList: bundle.janePatientList, patientMatches, appointments, carriedInvoices: bundle.carriedInvoices, carriedClaims, authorizationCarry, inventory: bundle.inventory, notes: bundle.notes, balances: bundle.balances, insurance: bundle.insurance,
    practitionerId, serviceId, practitionerVersion: staff[0]?.version, serviceVersion: services[0]?.version,
    counts: { patients: patients.length, appointments: appointments.length, notes: bundle.notes.length, balances: bundle.balances.length, insurance: planned.insurance, invoices: bundle.carriedInvoices.length, authorizations: authorizationCarry.authorizations.length, claims: carriedClaims.length },
    diagnostics, unmappedColumns: bundle.unmappedColumns, unmappedRows: bundle.unmappedRows,
    reconciliation: { source, planned, mismatches }, migrationReport, mappingDigest, mappingPrepared: !!preparation, preparation,
    requiresAcceptance, canApply: (input.janePatientList !== true || !!bundle.janePatientList?.reviewed) && !diagnostics.some(isError), existingJob: previous[0] ?? null }
}
