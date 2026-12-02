import { overflow } from '../scheduling/capacity'
import { normalizeBundle } from './formats.ts'
import { ImportError } from './errors.ts'
import { sha256, rows, one } from '../domain/model.ts'
import { chunks } from './batches.ts'
import { identityText } from './targets.ts'
import { planAuthorizationCarry } from './authorization-carry'
import { planClaimCarry } from './claim-carry.ts'
import { mappingReport } from './mapping-report.ts'

export type Totals = { patients: number; appointmentsByMonth: Record<string, number>; balancesByPatient: Record<string, number>; documents: number; insurance: number; invoices: number; authorizations: number; claims: number }
export type BundlePlan = Awaited<ReturnType<typeof planBundle>>
export const targetId = async (provider: string, kind: string, source: string) => 'movein-' + await sha256(JSON.stringify([provider, kind, source]))
export const isError = (d: { severity: string }) => d.severity.toLowerCase() === 'error'

function totals(bundle: ReturnType<typeof normalizeBundle>, appointments = bundle.appointments, timeZone = 'UTC', source = false): Totals {
  const appointmentsByMonth: Record<string, number> = {}, balancesByPatient: Record<string, number> = {}
  const monthInZone = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit' })
  for (const a of appointments) { const parts = monthInZone.formatToParts(new Date(a.startAt)); const month = parts.find(p => p.type === 'year')!.value + '-' + parts.find(p => p.type === 'month')!.value; appointmentsByMonth[month] = (appointmentsByMonth[month] ?? 0) + 1 }
  for (const b of bundle.balances) balancesByPatient[b.patientId] = (balancesByPatient[b.patientId] ?? 0) + b.cents
  const agingPatients = new Set(bundle.balances.map(b => b.patientId)), claimBalances = new Map<string, number>()
  for (const c of bundle.carriedClaims) claimBalances.set(c.patientId, (claimBalances.get(c.patientId) ?? 0) + c.balanceCents)
  for (const [patient, cents] of claimBalances) if (!source || !agingPatients.has(patient)) balancesByPatient[patient] = cents
  return { patients: bundle.patients.length, appointmentsByMonth, balancesByPatient, documents: bundle.notes.length, insurance: bundle.insurance.length + new Set(bundle.carriedAuthorizations.map(a => a.policySourceId)).size, invoices: bundle.carriedInvoices.length + (source ? bundle.inventory.filter(r => r.kind === 'invoices').length : 0), authorizations: bundle.carriedAuthorizations.length + (source ? bundle.inventory.filter(r => r.kind === 'authorizations').length : 0), claims: bundle.carriedClaims.length + (source ? bundle.inventory.filter(r => r.kind === 'claims').length : 0) }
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

export function sameReviewedControls(bundle: ReturnType<typeof normalizeBundle>, input: unknown, timeZone: string, reviewed: Totals) {
  const supplied = expectedTotals(input, totals(bundle, bundle.appointments, timeZone, true))
  return compare(supplied, reviewed).length === 0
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
  const previous = await rows(db, 'SELECT id,state FROM bm_movein_jobs WHERE source_json=?', sourceJson)
  const nativeVisits = bundle.appointments.some(a => !!a.cliniko)
  const [clients, erased, staff, services, rooms] = await Promise.all([
    rows(db, 'SELECT id,first_name,last_name,date_of_birth FROM bm_clients'), rows(db, 'SELECT identity_hash FROM bm_erasure_journal'),
    rows(db, "SELECT id,name,version,capacity FROM bm_staff WHERE active=1 AND role='practitioner' AND erased_at IS NULL AND (id=? OR ?=1)", practitionerId, Number(nativeVisits)),
    rows(db, 'SELECT id,name,version,capacity FROM bm_services WHERE active=1 AND (id=? OR ?=1)', serviceId, Number(nativeVisits)),
    nativeVisits ? rows(db, 'SELECT id,name,version FROM bm_rooms WHERE active=1') : [],
  ])
  const ownIds = new Set(await Promise.all(bundle.patients.map(p => targetId(bundle.provider, 'patient', p.sourceId))))
  const identities = new Set(clients.filter(c => !previous.length || !ownIds.has(c.id)).map(c => identityText(c.first_name, c.last_name, c.date_of_birth)))
  const erasedIdentities = new Set(erased.map(e => e.identity_hash))
  const patients = await Promise.all(bundle.patients.map(async p => ({ ...p, id: await targetId(bundle.provider, 'patient', p.sourceId), identityHash: await sha256(identityText(p.firstName, p.lastName, p.dateOfBirth)) })))
  const bundleIdentities = new Set<string>()
  for (const p of patients) {
    const location = { file: p.file, row: p.row }
    if (bundleIdentities.has(p.identityHash)) diagnostic('duplicate_patient_identity', `${p.firstName} ${p.lastName} (${p.file}, row ${p.row}) has the same name and birth date as another row. Resolve the identity before importing.`, true, location)
    bundleIdentities.add(p.identityHash)
    if (identities.has(identityText(p.firstName, p.lastName, p.dateOfBirth))) diagnostic('existing_patient', `${p.firstName} ${p.lastName} (${p.file}, row ${p.row}) already exists in Balm.`, true, location)
    if (erasedIdentities.has(p.identityHash)) diagnostic('erased_patient', `${p.firstName} ${p.lastName} (${p.file}, row ${p.row}) was previously erased.`, true, location)
  }
  const practitioner = staff.find(p => p.id === practitionerId), service = services.find(s => s.id === serviceId)
  const mapped = !!practitioner && !!service
  if (bundle.appointments.some(a => !a.cliniko) && !mapped) diagnostic('appointment_mapping_required', 'Map an active practitioner and service to import appointments. Unmapped appointments will be omitted.')
  const sourceNames = new Map<string, Set<string>>()
  const sourceLabels = new Map<string, string>()
  const ambiguousNames = new Set<string>()
  for (const slot of bundle.cliniko?.calendar ?? []) {
    for (const [key, name, id] of [['practitioner', slot.practitioner, slot.practitionerId], ['service', slot.service, slot.serviceId], ['business', slot.business, slot.businessId]]) {
      const sourceKey = JSON.stringify([key, name])
      const ids = sourceNames.get(sourceKey) ?? new Set<string>()
      if (id) {
        ids.add(id)
        const sourceId = JSON.stringify([key, id])
        const earlier = sourceLabels.get(sourceId)
        if (earlier !== undefined && earlier !== sourceKey) {
          ambiguousNames.add(earlier)
          ambiguousNames.add(sourceKey)
        }
        sourceLabels.set(sourceId, sourceKey)
      }
      sourceNames.set(sourceKey, ids)
    }
  }
  const unique = (candidates: typeof staff, kind: string, name: string) => {
    const sourceKey = JSON.stringify([kind, name])
    if (ambiguousNames.has(sourceKey) || sourceNames.get(sourceKey)?.size !== 1) return undefined
    const matches = candidates.filter(c => c.name === name)
    return matches.length === 1 ? matches[0] : undefined
  }
  const appointments = []
  const nativeOmissions: { file: string; row: number; sourceId: string; reason: string; explanation: string }[] = []
  const carriedCalendar = new Set<string>()
  for (const a of bundle.appointments) {
    const p = a.cliniko ? unique(staff, 'practitioner', a.cliniko.practitioner) : practitioner
    const s = a.cliniko ? unique(services, 'service', a.cliniko.service) : service
    const room = a.cliniko ? unique(rooms, 'business', a.cliniko.business) : undefined
    if (!p || !s || (a.cliniko && !room)) {
      if (a.cliniko) nativeOmissions.push({ file: a.file, row: a.row, sourceId: a.attendeeId!, reason: 'cliniko_visit_mapping', explanation: 'The practitioner, appointment type or business name is missing or ambiguous in Cliniko or Balm. The owner must resolve the mapping before carrying this visit.' })
      continue
    }
    if (a.cliniko) carriedCalendar.add(a.sourceId)
    appointments.push({ ...a, id: await targetId(bundle.provider, 'appointment', a.sourceId), practitionerId: p.id, practitionerVersion: p.version, serviceId: s.id, serviceVersion: s.version, roomId: room?.id ?? null, roomVersion: room?.version ?? null, capacity: Math.min(Number(p.capacity), Number(s.capacity)) })
  }
  for (const event of bundle.cliniko?.calendar ?? []) {
    if (!carriedCalendar.has(event.sourceId)) nativeOmissions.push({ file: event.file, row: event.row, sourceId: event.sourceId, reason: event.group ? 'cliniko_group_visit' : 'cliniko_no_carried_attendee', explanation: event.group ? 'Group calendar events require group capacity and attendance records.' : 'No mapped active individual attendee for this calendar event. Unavailable blocks and empty slots cannot become patient visits.' })
  }
  const planned = totals(bundle, appointments, timeZone)
  const ordered = appointments.filter(a => a.status === 'booked' || (a.cliniko && a.status === 'attended')).sort((a, b) => a.startAt.localeCompare(b.startAt))
  const at = new Date().toISOString()
  const roomVisits = new Map<string, typeof ordered[number]>()
  const visits = new Map<string, { id: string; start_at: string; end_at: string; capacity: number; visit: typeof ordered[number] }[]>()
  for (const a of ordered) {
    if (a.roomId) {
      const prior = roomVisits.get(a.roomId)
      if (prior && prior.endAt > a.startAt) diagnostic('imported_room_overlap', `This visit overlaps the same destination room in ${prior.file}, row ${prior.row}. Review the room assignment for both visits.`, a.endAt > at && prior.endAt > at, { file: a.file, row: a.row })
      if (!prior || prior.endAt < a.endAt) roomVisits.set(a.roomId, a)
    }
    const placed = (visits.get(a.practitionerId) ?? []).filter(p => p.end_at > a.startAt)
    const clash = overflow(placed, a.capacity, a.startAt, a.endAt) as (typeof placed)[number] | null
    if (clash) diagnostic('imported_overlap', `Visits in ${clash.visit.file}, row ${clash.visit.row}, and ${a.file}, row ${a.row} overlap beyond the practitioner’s capacity of ${a.capacity}. Both are kept; check the assigned practitioner.`)
    placed.push({ id: a.id, start_at: a.startAt, end_at: a.endAt, capacity: a.capacity, visit: a })
    visits.set(a.practitionerId, placed)
  }
  if (!previous.length) {
    for (const group of chunks(ordered.filter(a => a.roomId))) {
      const spans = group.map(({ roomId, startAt, endAt, file, row }) => ({ roomId, startAt, endAt, file, row }))
      const conflicts = await rows(db, `SELECT json_extract(p.value,'$.file') AS file, json_extract(p.value,'$.row') AS row,
        MAX(a.end_at>?1 AND json_extract(p.value,'$.endAt')>?1) AS upcoming
        FROM json_each(?2) p JOIN bm_appointments a ON a.room_id=json_extract(p.value,'$.roomId')
        WHERE a.status IN ('booked','attended') AND a.start_at<json_extract(p.value,'$.endAt') AND a.end_at>json_extract(p.value,'$.startAt')
        GROUP BY p.key`, at, JSON.stringify(spans))
      for (const conflict of conflicts) diagnostic('imported_room_overlap', 'This destination room already holds a visit during the source appointment.', !!conflict.upcoming, { file: conflict.file, row: conflict.row })
    }
  }
  const mismatches = compare(source, planned)
  const claimPatients = new Set(bundle.carriedClaims.map(c => c.patientId)), agingPatients = new Set(bundle.balances.map(b => b.patientId))
  for (const patientId of claimPatients) if (!agingPatients.has(patientId)) diagnostic('claim_aging_required', 'Upload the independent source aging balance for each patient with carried claims.', true)
  const carriedClaims = await planClaimCarry(db, bundle, patients, previous[0]?.id, diagnostics)
  if (bundle.carriedClaims.length) for (const mismatch of mismatches.filter(m => m.metric.startsWith('balancesByPatient:') && claimPatients.has(m.metric.slice('balancesByPatient:'.length)))) diagnostic('claim_balance_mismatch', 'Carried claim balances must match the source aging exactly; this difference cannot be accepted.', true)
  const agingByPatient = new Map(bundle.balances.map(b => [b.patientId, b]))
  const invoiceBalances = new Map<string, number>()
  for (const invoice of bundle.carriedInvoices) invoiceBalances.set(invoice.patientId, (invoiceBalances.get(invoice.patientId) ?? 0) + invoice.balanceCents)
  for (const [patientId, cents] of invoiceBalances) {
    const aging = agingByPatient.get(patientId)
    if (!aging) diagnostic('invoice_aging_required', 'Upload independent net source aging for every patient with carried invoices.', true)
    else if (aging.cents !== cents || source.balancesByPatient[patientId] !== cents) diagnostic('invoice_balance_mismatch', 'Carried invoice balances must match independent net aging and the source control exactly; reconcile credits and missing invoices before cutover.', true)
  }
  const authorizationCarry = await planAuthorizationCarry(db, bundle, patients, diagnostics, timeZone)
  const fingerprint = await sha256(JSON.stringify({ version: 1, bundle, practitionerId, serviceId, expectedTotals: source, timeZone, ...(authorizationCarry.authorizations.length ? { authorizationMappings: authorizationCarry.mappings } : {}), ...(carriedClaims.length ? { claimPayers: carriedClaims.map(c => [c.payerId, c.payerVersion]) } : {}), ...(nativeVisits ? { clinikoAppointments: appointments.filter(a => a.cliniko).map(a => [a.id, a.practitionerId, a.practitionerVersion, a.serviceId, a.serviceVersion, a.roomId, a.roomVersion]) } : {}) }))
  const migrationReport = mappingReport(bundle, diagnostics, source, planned, mismatches, mapped, nativeOmissions, appointments)
  if (migrationReport.nativeFiles?.some(f => f.planned + f.omitted !== f.in)) diagnostic('unreconciled_source_rows', 'Every Cliniko source row needs a destination or a recorded omission before cutover.', true)
  const mappingDigest = await sha256(JSON.stringify({ fingerprint, migrationReport }))
  const preparation = await one(db, "SELECT actor_email,actor_role FROM bm_audit WHERE action='movein.mapping_prepared' AND subject_id=? AND detail=? ORDER BY sequence DESC LIMIT 1", fingerprint, mappingDigest)
  const requiresAcceptance = mismatches.length > 0 || diagnostics.some(d => !isError(d)) || bundle.unmappedColumns.length > 0 || bundle.unmappedRows.length > 0 || migrationReport.unmappedRecords.length > 0
  return { bundle, sourceJson, sourcePayload, timeZone, settingsVersion: settings!.version, provider: bundle.provider, fingerprint, patients, appointments, carriedInvoices: bundle.carriedInvoices, carriedClaims, authorizationCarry, inventory: bundle.inventory, notes: bundle.notes, balances: bundle.balances, insurance: bundle.insurance,
    practitionerId, serviceId,
    counts: { patients: patients.length, appointments: appointments.length, notes: bundle.notes.length, balances: bundle.balances.length, insurance: planned.insurance, invoices: bundle.carriedInvoices.length, authorizations: authorizationCarry.authorizations.length, claims: carriedClaims.length },
    diagnostics, unmappedColumns: bundle.unmappedColumns, unmappedRows: bundle.unmappedRows,
    reconciliation: { source, planned, mismatches }, migrationReport, mappingDigest, mappingPrepared: !!preparation, preparation,
    requiresAcceptance, canApply: !diagnostics.some(isError), existingJob: previous[0] ?? null }
}
