import type { Bundle, BundleFile, DateFormat, Location } from './formats'
import { headerKey } from './formats/columns'
import type { CsvRow } from './formats/reader'
import { calendarDate, timestamp, usdCents } from './formats/values'

const slotFields = {
  startAt: ['start time'], endAt: ['end time'], group: ['group appointment'],
  practitioner: ['practitioner'], practitionerId: ['practitioner id'],
  service: ['appointment type'], serviceId: ['appointment type id'],
  business: ['business'], businessId: ['business id'],
}
const layouts = {
  calendar: { id: ['appointment id'], ...slotFields },
  attendees: { id: ['id'], appointmentId: ['appointment id'], patientId: ['patient id'], ...slotFields, arrived: ['arrived'] },
  notes: { id: ['treatment note id'], patientId: ['patient id'], title: ['title'], body: ['text'], createdAt: ['createdat', 'created at'], draft: ['draft'], author: ['practitioner'] },
  invoices: { id: ['invoice id'], patientId: ['patient id'], issuedOn: ['issue date'], billedCents: ['invoice amount'], balanceCents: ['outstanding', 'outstanding amount'], status: ['status'] },
}
type NativeKind = keyof typeof layouts
export type ClinikoSlot = {
  startAt: string; endAt: string; practitioner: string; practitionerId: string; service: string; serviceId: string; business: string; businessId: string; group: boolean
}
type Omission = Location & { sourceId: string; reason: string; explanation: string }
type CalendarEvent = Location & ClinikoSlot & { sourceId: string }
type NativeFile = { file: string; kind: string; in: number }
export type ClinikoImport = {
  files: NativeFile[]
  omissions: Omission[]
  calendar: CalendarEvent[]
  retainedLinks?: (Location & { sourceId: string; column: string })[]
}

export const currencyHeaders = ['currency', 'currency code']

export function checkUsd(value: string) {
  if (value.toUpperCase() !== 'USD') throw new Error('The source currency must be USD to carry this amount without conversion.')
}

export function clinikoLayout(provider: string, kind: string, headers: string[]) {
  if (provider !== 'cliniko') return null
  if (kind === 'calendar' || kind === 'attendees') return layouts[kind]
  const key = kind === 'notes' ? 'treatment note id' : kind === 'invoices' ? 'invoice id' : ''
  return key && headers.map(headerKey).includes(key) ? layouts[kind as NativeKind] : null
}

export function clinikoState(bundle: Bundle) {
  return bundle.cliniko ??= { files: [], omissions: [], calendar: [] }
}

export function clinikoOmission(bundle: Bundle, location: Location, sourceId: string, reason: string, explanation: string) {
  clinikoState(bundle).omissions.push({ file: location.file, row: location.row, sourceId, reason, explanation })
}

export function archivedValue(flag: string, at: string) {
  const value = flag.trim().toLowerCase()
  if (!['', 'no', 'false', '0', 'archived', 'yes', 'true', '1'].includes(value)) throw new Error('Unrecognized Cliniko archive flag.')
  return Boolean(at.trim()) || ['archived', 'yes', 'true', '1'].includes(value)
}

function booleanValue(value: string) {
  if (['yes', 'true', '1'].includes(value.toLowerCase())) return true
  if (['no', 'false', '0'].includes(value.toLowerCase())) return false
  throw new Error('Expected an explicit Cliniko yes/no or true/false value.')
}

/** Cliniko's data CSV displays an offset after the clock, without a colon. */
function instant(value: string) {
  return timestamp(value.replace(/\s+([+-]\d{2})(\d{2})$/, '$1:$2'))
}

export function normalizeCliniko(bundle: Bundle, file: BundleFile, rows: CsvRow[], format: DateFormat, seen: Set<string>) {
  const headers = rows[0]?.cells.map(headerKey) ?? []
  const layout = clinikoLayout(bundle.provider, file.kind, headers)
  if (!layout) return false
  const native = clinikoState(bundle)
  const body = rows.slice(1).filter(r => r.cells.some(c => c.trim()))
  native.files.push({ file: file.name, kind: file.kind, in: body.length })
  const understood = new Set([...Object.values(layout).flat(), 'archived?', 'archived at', ...(file.kind === 'invoices' ? currencyHeaders : []), ...(file.kind === 'attendees' ? ['cancelled', 'did not arrive'] : [])])
  const covered = new Set<string>()
  headers.forEach((key, index) => {
    if (!understood.has(key)) bundle.unmappedColumns.push({ file: file.name, column: rows[0].cells[index].trim() })
    if (!key || covered.has(key)) bundle.diagnostics.push({ severity: 'error', code: 'invalid_headers', file: file.name, row: 1, message: 'Cliniko CSV headers must be nonempty and unique.' })
    covered.add(key)
  })
  const indexes = new Map<string, number>()
  for (const [key, names] of Object.entries(layout)) {
    const matches = names.map((name: string) => headers.indexOf(name)).filter((index: number) => index >= 0)
    if (matches.length !== 1) bundle.diagnostics.push({ severity: 'error', code: 'invalid_headers', file: file.name, row: 1, message: 'Expected exactly one Cliniko column for ' + names[0] + '.' })
    else indexes.set(key, matches[0])
  }
  if (bundle.diagnostics.some(d => d.file === file.name && d.severity === 'error')) {
    for (const row of body) bundle.unmappedRows.push({ file: file.name, row: row.row, reason: 'invalid_headers' })
    return true
  }

  if (file.kind === 'invoices') {
    for (const invoice of [...bundle.carriedInvoices, ...bundle.inventory.filter(r => r.kind === 'invoices')]) seen.add(JSON.stringify(['invoices', invoice.sourceId]))
  } else if (file.kind === 'notes') {
    for (const note of bundle.notes) seen.add(JSON.stringify(['notes', note.sourceId]))
  }
  const visitIds = new Set(bundle.appointments.map(a => a.sourceId))
  const calendars = new Map(native.calendar.map(event => [event.sourceId, event]))
  const patients = new Set(bundle.patients.map(patient => patient.sourceId))
  for (const { cells, row } of body) {
    const location = { file: file.name, row }
    const get = (key: string) => (cells[indexes.get(key) ?? headers.indexOf(key)] ?? '').trim()
    const id = get('id')
    const omit = (reason: string, explanation: string) => clinikoOmission(bundle, location, id, reason, explanation)
    try {
      if (cells.length !== headers.length) throw new Error('This Cliniko row has a different number of cells than its header.')
      if (!/^\d{1,30}$/.test(id)) throw new Error('A complete Cliniko identifier is required. Download Data file (.csv) to preserve long IDs.')
      const key = JSON.stringify([file.kind, id])
      if (seen.has(key)) throw new Error('Duplicate Cliniko source ID. Resolve the duplicate in the original report before cutover.')
      seen.add(key)
      if (archivedValue(get('archived?'), get('archived at'))) {
        omit('cliniko_archived', 'Archived in Cliniko. Retain the original without activating this row in Balm.')
        continue
      }
      if (file.kind === 'calendar' || file.kind === 'attendees') {
        const noteColumn = file.kind === 'calendar' ? 'notes' : 'note'
        if (/https?:\/\//i.test(get(noteColumn))) {
          const links = native.retainedLinks ??= []
          links.push({ ...location, sourceId: id, column: noteColumn })
        }
        const slot: ClinikoSlot = {
          startAt: instant(get('startAt')), endAt: instant(get('endAt')),
          practitioner: get('practitioner'), practitionerId: get('practitionerId'),
          service: get('service'), serviceId: get('serviceId'),
          business: get('business'), businessId: get('businessId'),
          group: get('group') ? booleanValue(get('group')) : false,
        }
        if (slot.endAt <= slot.startAt) throw new Error('Appointment end must be after its start.')
        if (file.kind === 'calendar') {
          native.calendar.push({ ...location, ...slot, sourceId: id })
          continue
        }
        const appointmentId = get('appointmentId'), event = calendars.get(appointmentId)
        if (!event) { omit('cliniko_calendar_missing', 'The matching active Calendar events row is missing. Include both exports for the same date range.'); continue }
        if (Object.entries(slot).some(([key, value]) => event[key as keyof ClinikoSlot] !== value)) throw new Error('The attendee and Calendar events rows disagree about time, practitioner, service, location or group status.')
        if (slot.group) { omit('cliniko_group_visit', 'Group attendance cannot be recreated as a one-patient Balm appointment.'); continue }
        if (![slot.practitionerId, slot.serviceId, slot.businessId].every(sourceId => /^\d{1,30}$/.test(sourceId))) {
          omit('cliniko_visit_mapping', 'The individual visit lacks a complete source practitioner, appointment type or business ID.')
          continue
        }
        if (!patients.has(get('patientId'))) { omit('cliniko_patient_missing', 'The patient is missing from the active Patients export.'); continue }
        if (visitIds.has(appointmentId)) throw new Error('Multiple active attendees for an individual appointment. Resolve the source conflict.')
        const cancelled = get('cancelled') && booleanValue(get('cancelled')), didNotArrive = get('did not arrive') && booleanValue(get('did not arrive'))
        const arrived = booleanValue(get('arrived'))
        if ([cancelled, didNotArrive, arrived].filter(Boolean).length > 1) throw new Error('Conflicting Cliniko attendance states. Review the original appointment before cutover.')
        const status = cancelled ? 'cancelled' : didNotArrive ? 'no_show' : arrived ? 'attended' : 'booked'
        if (status === 'booked' && !get('cancelled') && !get('did not arrive')) bundle.diagnostics.push({ ...location, severity: 'warning', code: 'cliniko_not_arrived', message: 'Arrived is false and the export gives no cancellation or no-show flag. Review this unconfirmed booking before use.' })
        visitIds.add(appointmentId)
        bundle.appointments.push({ ...location, sourceId: appointmentId, patientId: get('patientId'), startAt: slot.startAt, endAt: slot.endAt, status, cliniko: slot, attendeeId: id })
        continue
      }
      const patientId = get('patientId')
      if (!patients.has(patientId)) { omit('cliniko_patient_missing', 'The patient is missing from the active Patients export.'); continue }
      if (file.kind === 'notes') {
        if (get('draft') && booleanValue(get('draft'))) { omit('cliniko_draft_note', 'Cliniko draft remains in the original export because Balm historical notes are read-only.'); continue }
        const title = get('title'), body = cells[indexes.get('body')!], authoredAt = get('createdAt'), author = get('author')
        if (!title || title.length > 240 || !body.trim() || body.length > 100_000 || !author) throw new Error('Historical notes require a title, practitioner and note text (up to 100,000 characters).')
        instant(authoredAt)
        bundle.notes.push({ ...location, sourceId: id, patientId, title, body, date: authoredAt.slice(0, 10), provenance: { author, authoredAt } })
        continue
      }
      const status = get('status').toLowerCase()
      if (!['open', 'paid'].includes(status)) { omit('cliniko_invoice_state', 'Only open and paid Cliniko invoices have a supported historical state.'); continue }
      for (const key of currencyHeaders) if (covered.has(key)) checkUsd(get(key))
      const issued = calendarDate(get('issuedOn'), format)
      if (issued.ambiguous) bundle.diagnostics.push({ ...location, severity: 'warning', code: 'ambiguous_date', column: 'Issue Date', message: `Issue Date was interpreted as ${issued.value} using ${format}. Review the day and month.` })
      const billedCents = usdCents(get('billedCents')), balanceCents = usdCents(get('balanceCents'))
      if (billedCents < 0 || balanceCents < 0 || balanceCents > billedCents || (status === 'paid') !== (balanceCents === 0)) throw new Error('Invoice status and outstanding amount disagree or cannot be reconciled in USD.')
      bundle.carriedInvoices.push({ ...location, sourceId: id, patientId, reference: id, issuedOn: issued.value, billedCents, balanceCents })
    } catch (error) {
      bundle.diagnostics.push({ ...location, severity: 'error', code: 'invalid_cliniko_row', message: error instanceof Error ? error.message : 'Invalid Cliniko row.' })
      bundle.unmappedRows.push({ ...location, reason: 'invalid_cliniko_row' })
    }
  }
  return true
}
