import { exportGuide } from './movein-guide'
import { dateFormats } from '../movein/csv'
import { janePatientFields, type JaneColumns } from '../movein/jane-patients'
import { fileField } from '../forms'
import { dollarsField, empty, entry, field, form, h, hidden, money, panel, practitioners, result, rows, select, services, stamp, textarea, usDate, when, zoneOf } from './shared'

const providers: [string, string][] = [['cliniko', 'Cliniko'], ['webpt', 'WebPT'], ['simplepractice', 'SimplePractice'], ['jane', 'Jane'], ['fusion', 'Ensora Fusion']]
const table = (heads: string[], body: string[][], className = '') => `<div class="table"><table class="${h(className)}"><thead><tr>${heads.map(x => `<th>${h(x)}</th>`).join('')}</tr></thead><tbody>${body.map(r => `<tr>${r.map((v, i) => `<td data-label="${h(heads[i])}">${v}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
const label = (s: any) => providers.find(([id]) => id === s)?.[1] ?? s

function upload(s: any) {
  const body = select('provider', 'Move from', providers, 'cliniko')
    + '<label>Patient list (.csv, .xlsx or .xls)<input type="file" name="patients" accept=".csv,.xlsx,.xls,text/csv" required></label>'
    + '<details><summary>Also bring a WebPT Scheduled Visits report</summary><p>Use the report named in the WebPT instructions below. Balm matches each visit to one patient in the patient list. Two patients with the same name need a report with enough information to distinguish them; Balm will stop and name those rows.</p><label>Scheduled Visits (.csv)<input type="file" name="appointments" accept=".csv,text/csv"></label>'
    + select('practitionerId', 'Assign these visits to', [['', 'Choose a practitioner'], ...practitioners(s).map(p => [p.id, p.name] as [string, string])], '', '')
    + select('serviceId', 'Service for these visits', [['', 'Choose a service'], ...services(s).map(p => [p.id, p.name] as [string, string])], '', '')
    + '<p class="help">Each upload assigns its visits to one practitioner and service. Export one therapist and appointment type at a time in WebPT. Times are read in your clinic’s time zone.</p></details>'
    + '<details><summary>Reconcile inventories or carry records</summary><p>Reviewed inventories list records still to carry. An inventory retains original references without creating an invoice, usable authorization or claim. Use the documented carry formats for historical invoices, open claims or usable authorizations instead.</p>'
    + '<p>Open claims can instead use the reviewed claim carry format in the guide, with a configured Balm payer identifier and the original aging balances. Carried receivables prevent undo, even before payment, to preserve their custody.</p>'
    + '<label>Source aging balances for carried records (.csv)<input type="file" name="balances" accept=".csv,text/csv"></label>'
    + ['invoices', 'authorizations', 'claims'].map(kind => `<label>${h(kind === 'claims' ? 'Claims inventory or carry' : kind === 'authorizations' ? 'Authorizations inventory or carry' : 'Invoices inventory or carry')} (.csv)<input type="file" name="${kind}" accept=".csv,text/csv"></label>`).join('') + '</details>'
    + select('dateFormat', 'Dates in the files', dateFormats, 'MDY')
    + field('expectedPatients', 'Patient count reported by your old system (optional)', '', 'number', 'min="0" step="1"')
    + '<p class="help">Up to 50,000 records and 20 MB per file. Large imports are processed in smaller groups automatically. You review the totals before any record is added.</p><button type="submit">Preview move-in</button>'
  return panel('Upload your exports', '<p>Download the patient list below and upload it as it is. For Jane, choose the Patient List CSV, then map its columns in Balm.</p><form method="post" enctype="multipart/form-data" action="/app/action?name=movein.prepare&amp;returnTo=%2Fapp%2Fimport">' + body + '</form>' + exportGuide())
}

function janePreview(s: any, data: any) {
  const { headers, columns, recordCount, reviewed } = data.janePatientList as { headers: string[]; columns: JaneColumns; recordCount: number; reviewed: boolean }
  const input = data.reviewInput
  const source = { provider: input.provider, dateFormat: input.dateFormat, janePatientList: true }
  const file = input.files[0]
  const original = hidden('janeCsvName', file.name) + hidden('janeCsvBase64', fileField(file.csv))
  const choices: [unknown, unknown][] = [['', 'Leave unmapped'], ...headers.map((name, index): [number, string] => [index, `${index + 1}. ${name}`])]
  const controls = Object.entries(janePatientFields).map(([key, title]) =>
    select('janeColumn_' + key, title, choices, columns[key as keyof JaneColumns] ?? '', '')).join('')
  const editor = form('movein.prepare', '/app/import', original + hidden('bundleBase64', fileField(JSON.stringify(source))) + hidden('editJaneMapping', '1')
    + controls + select('dateFormat', 'Birth dates in the file', dateFormats, input.dateFormat ?? 'MDY')
    + field('expectedPatients', 'Patient count reported by Jane (optional)', input.expectedTotals?.patients ?? '', 'number', 'min="0" step="1"'), 'Preview mapped patients', false, 'multipart/form-data')
  const diagnostics = (data.diagnostics ?? []).map((d: any) => `${d.row ? `Row ${d.row}. ` : ''}${d.message}`)
  const issues = diagnostics.length ? '<ul>' + diagnostics.map((message: string) => `<li>${h(message)}</li>`).join('') + '</ul>' : ''
  const mapping = `<p>${h(file.name)} · ${h(recordCount)} patient rows</p><p>Choose a source column for each field you want to import. Map first and last names separately or choose a full name. For each patient, Balm needs a patient number, a birth date or an email address.</p>${editor}`
  if (!reviewed) return panel('Map Jane Patient List columns', issues + mapping, 'full movein-preview')

  const matches = new Map<number, { status: string; clientIds?: string[] }>(data.patientMatches.map((p: any) => [p.row, p]))
  const labels: Record<string, string> = { new: 'New patient', imported: 'Already imported', undone: 'Import was undone', existing: 'Possible match in Balm', ambiguous: 'Ambiguous identity' }
  const blockedRows = new Set(data.diagnostics.filter((d: any) => d.severity === 'error' && d.row > 1).map((d: any) => d.row))
  const records = data.patients.map((p: any) => {
    const match = matches.get(p.row)!
    const links = match.clientIds?.slice(0, 5).map((id, i) => `<a href="/app/clients/${encodeURIComponent(id)}">Balm patient ${i + 1}</a>`).join(' · ')
    return [h(p.row), h(`${p.firstName} ${p.lastName}`), h(p.dateOfBirth ? usDate(p.dateOfBirth, zoneOf(s)) : '—'), h(p.email ?? '—'), h(p.phone ?? '—'),
      h(p.sourceId.startsWith('derived:') ? '—' : p.sourceId), h(match.status === 'new' && blockedRows.has(p.row) ? 'Review required' : labels[match.status]) + (links ? `<div>${links}</div>` : '')]
  })
  const sourceCount = data.reconciliation.source.patients
  const newPatients = [...matches].filter(([row, match]) => match.status === 'new' && !blockedRows.has(row)).length
  const imported = [...matches.values()].filter(match => match.status === 'imported').length
  const undone = [...matches.values()].filter(match => match.status === 'undone').length
  const summary = table(['Total', 'Patients'], [
    ['Rows in CSV', h(recordCount)],
    ...(input.expectedTotals?.patients === undefined ? [] : [['Jane control total', h(sourceCount)]]),
    ['Mapped rows', h(data.reconciliation.planned.patients)], ['New patients', h(newPatients)],
    ['Already imported', h(imported)], ...(undone ? [['Previously undone', h(undone)]] : []),
    ['Rows needing review', h(blockedRows.size)],
  ])
  const omitted = data.migrationReport.fields.map((f: { target: string | null; column: string }, index: number) =>
    f.target ? '' : `<li>${h(`${index + 1}. ${f.column}`)}</li>`).join('')
  const differences = data.reconciliation.mismatches.length ? '<p><strong>The Jane control total differs from the number of mapped patients.</strong> Check the count or explain the difference before approval.</p>' : ''
  const carry = original + hidden('bundleBase64', fileField(JSON.stringify({ ...source, janeColumns: columns, expectedTotals: input.expectedTotals }))) + hidden('fingerprint', data.fingerprint)
  const approval = data.canApply && data.mappingPrepared ? form('movein.cutover', '/app/import', carry
    + (data.requiresAcceptance && !data.existingJob ? textarea('acceptanceReason', 'Reason for accepting differences or omitted columns', input.acceptanceReason ?? '', 'maxlength="1000" required') : '')
    + `<label class="check"><input type="checkbox" name="mappingApproval" value="${h(data.mappingDigest)}" required><span>I approve this column mapping, omissions and totals.</span></label>
      <label class="check"><input type="checkbox" name="cutoverApproval" value="${h(data.fingerprint)}" required><span>I approve importing this reviewed patient list.</span></label>`, 'Apply move-in', false, 'multipart/form-data')
    : '<p><strong>Resolve the listed issues and preview the mapped patients again before applying.</strong></p>'
  return panel('Jane Patient List preview', '<p>Review the patient matches, omitted columns and totals. New patients are added after approval.</p>'
    + (data.existingJob ? `<p><strong>This patient list was already ${h(data.existingJob.state)}. Applying it again changes nothing.</strong></p>` : '')
    + '<details><summary>Change column mapping or source total</summary>' + mapping + '</details>'
    + janeMappingTable(data.migrationReport)
    + '<h3>Patient matches</h3>' + table(['CSV row', 'Patient', 'Birth date', 'Email', 'Phone', 'Jane patient number', 'Match'], records, 'movein-records')
    + issues + (omitted ? '<h3>Omitted columns</h3><ul>' + omitted + '</ul>' : '')
    + '<h3>Patient totals</h3>' + summary + differences + approval, 'full movein-preview')
}

function janeMappingTable(report: { fields: { column: string; target: keyof JaneColumns | null }[] }, title = 'Column mapping') {
  return `<h3>${h(title)}</h3>`
    + table(['Source column', 'Destination'], report.fields.map((field, index) => [
      h(`${index + 1}. ${field.column}`), h(field.target ? janePatientFields[field.target] : 'Omitted'),
    ]), 'movein-records')
}

function mappingProposal(data: any) {
  const report = data.migrationReport
  if (!report) return ''
  if (report.method === 'owner-selected-columns') return janeMappingTable(report, 'Approved field mapping')
  return '<h3>Proposed field mapping</h3><p>The migration assistant uses the same supported header rules as the importer. Review every omitted field; unusual fields are never assigned a meaning automatically. Examples below are visible only to the owner.</p>'
    + table(['File', 'Source column', 'Proposed destination', 'Examples of omitted values'], report.fields.map((f: any) => [h(f.file), h(f.column), h(f.target ?? 'Omitted — no supported field'), (f.examples ?? []).map((e: any) => `Row ${h(e.row)}: ${h(e.value)}`).join('<br>')]), 'movein-records')
    + (report.unmappedRecords.length ? '<h3>Records needing a decision</h3><ul>' + report.unmappedRecords.map((r: any) => `<li>${h(r.file)}, row ${h(r.row)}: ${h(r.explanations.join(' '))} ${r.blocking ? '<strong>Cutover is blocked.</strong>' : 'This record is omitted; resolve it or explicitly accept the omission.'}</li>`).join('') + '</ul>' : '')
    + (report.balanceDifferences.length ? '<h3>Why balances differ</h3><ul>' + report.balanceDifferences.map((d: any) => `<li>Patient source ID ${h(d.patientId)}: ${h(d.explanation)}${d.records.map((r: any) => ` ${h(r.file)}, row ${h(r.row)}: ${h(money(r.cents))}.`).join('')}</li>`).join('') + '</ul>' : '')
    + (report.countDifferences.length ? '<ul>' + report.countDifferences.map((d: any) => `<li>${h(d.metric)}: ${h(d.explanation)}</li>`).join('') + '</ul>' : '')
}

function totals(data: any, input: any) {
  const r = data.reconciliation, source = r.source, planned = r.planned
  const expected = input.expectedTotals ?? {}
  const names = new Map(data.patients.map((p: any) => [p.sourceId, `${p.firstName} ${p.lastName}`]))
  const compare = [[h('Patients'), field('expectedPatients', 'Source patients', source.patients, 'number', 'min="0" step="1" required'), h(planned.patients)]]
  for (const month of [...new Set([...Object.keys(source.appointmentsByMonth), ...Object.keys(planned.appointmentsByMonth)])].sort()) compare.push([h(`Appointments · ${month}`), field('month_' + month, `Source appointments in ${month}`, expected.appointmentsByMonth?.[month] ?? source.appointmentsByMonth[month] ?? 0, 'number', 'min="0" step="1" required'), h(planned.appointmentsByMonth[month] ?? 0)])
  for (const id of [...new Set([...Object.keys(source.balancesByPatient), ...Object.keys(planned.balancesByPatient)])].sort()) compare.push([h(`Open balance · ${names.get(id) ?? id} (${id})`), field('balance_' + id, `Source balance for ${names.get(id) ?? id}`, dollarsField(expected.balancesByPatient?.[id] ?? source.balancesByPatient[id] ?? 0), 'text', 'inputmode="decimal" required'), h(money(planned.balancesByPatient[id] ?? 0))])
  for (const [key, label] of [['documents', 'Historical documents'], ['insurance', 'Insurance policies'], ['invoices', 'Invoices'], ['authorizations', 'Carried authorizations'], ['claims', 'Carried open claims']]) compare.push([h(label), field('expected' + key[0].toUpperCase() + key.slice(1), 'Source ' + label.toLowerCase(), source[key] ?? 0, 'number', 'min="0" step="1" required'), h(planned[key] ?? 0)])
  return '<h3>Check your totals before switching</h3><p>Compare the file with the totals reported by your old system. Enter a different source total and choose <strong>Check totals again</strong> to see each difference. Balances are opening balances, separate from Balm invoices.</p>' + table(['Total', 'Source / file', 'Balm after import'], compare)
}

function preview(s: any, notice: any) {
  const data = result(notice)
  if (!data?.reconciliation || !data.fingerprint || !data.reviewInput) return ''
  if (data.janePatientList) return janePreview(s, data)
  const input = data.reviewInput
  const omitted = new Map<string, string[]>()
  for (const column of data.unmappedColumns ?? []) omitted.set(column.file, [...(omitted.get(column.file) ?? []), column.column])
  const invoiceRows = (data.carriedInvoices ?? []).map((i: any) => [h('Historical invoice carried'), h(i.reference), h(i.patientId), h(i.issuedOn), h(money(i.billedCents)), h(money(i.balanceCents))])
  const diagnostics = [...(data.diagnostics ?? []).map((d: any) => `${d.file || 'Import'}${d.row ? `, row ${d.row}` : ''}${d.column ? `, column ${d.column}` : ''}: ${d.message}`), ...[...omitted].map(([file, columns]) => `${file}: columns left out: ${columns.join(', ')}.`), ...(data.unmappedRows ?? []).map((d: any) => `${d.file}, row ${d.row}: This row could not be imported; see the explanation above.`)]
  const errors = (data.diagnostics ?? []).some((d: any) => d.severity === 'error')
  const names = new Map(data.patients.map((p: any) => [p.sourceId, `${p.firstName} ${p.lastName}`]))
  const differenceLabel = (m: any) => {
    if (String(m.metric).startsWith('balancesByPatient:')) return `Open balance for ${names.get(m.metric.slice(18)) ?? m.metric.slice(18)}: source ${money(m.source)}, Balm ${money(m.planned)}`
    if (String(m.metric).startsWith('appointmentsByMonth:')) return `Appointments in ${m.metric.slice(20)}: source ${m.source}, Balm ${m.planned}`
    return `${({ patients: 'Patients', documents: 'Historical documents', insurance: 'Insurance policies', invoices: 'Invoices', authorizations: 'Carried authorizations', claims: 'Carried open claims' } as Record<string, string>)[m.metric] ?? 'Total'}: source ${m.source}, Balm ${m.planned}`
  }
  const differences = data.reconciliation.mismatches ?? []
  const differenceText = differences.length ? '<div class="notice" role="status"><strong>Totals differ. Apply is blocked until you resolve or explicitly accept the differences.</strong><ul>' + differences.map((m: any) => `<li>${h(typeof m === 'string' ? m : differenceLabel(m))}</li>`).join('') + '</ul></div>' : '<p><strong>All compared totals match.</strong></p>'
  const counts = table(['Record', 'Patient / original number', 'File and row', 'Preview'], [
    ...data.patients.map((p: any) => ['Patient', h(p.sourceId.startsWith('derived:') ? 'Name and email or birth date' : p.sourceId), h(`${p.file}, row ${p.row}`),
      h(`${p.firstName} ${p.lastName} · ${p.dateOfBirth ? usDate(p.dateOfBirth, zoneOf(s)) : 'No birth date'}`) + `<div>Email: ${h(p.email || 'Not supplied')}</div><div>Phone: ${h(p.phone || 'Not supplied')}</div>`]),
    ...data.appointments.map((a: any) => ['Appointment', h(names.get(a.patientId) ?? a.patientId), h(`${a.file}, row ${a.row}`), `${when(s, a.startAt)} · ${h(a.status)}`]),
    ...data.notes.map((n: any) => ['Read-only document', h(names.get(n.patientId) ?? n.patientId), h(`${n.file}, row ${n.row}`), h(n.title)]),
    ...(data.inventory ?? []).map((r: any) => [h(r.kind + ' inventory — not carried'), h(names.get(r.patientId) ?? r.patientId), h(`${r.file}, row ${r.row}`), h(`${r.sourceId} · ${r.reference}`)]),
    ...(data.authorizationCarry?.authorizations ?? []).map((r: any) => ['Authorization carried', h(names.get(r.patientId) ?? r.patientId), h(`${r.file}, row ${r.row}`), h(`${r.number} · ${r.allowance - r.used} ${r.allowanceKind} at cutover · ${r.startsOn} to ${r.endsOn}`) + '<div>' + [
      ['Original allowance', `${r.allowance} ${r.allowanceKind}`], ['Prior usage', `${r.used} ${r.allowanceKind}`], ['Cutover', r.cutoverOn],
      ['CPT scope', r.cptScope.length ? r.cptScope.join(', ') : 'All CPT codes'], ['Reservation', r.allowanceKind === 'units' ? `${r.unitsPerVisit} units per visit` : '1 visit per booking'],
      ['Practitioner', r.practitionerId ? (practitioners(s).find(p => p.id === r.practitionerId)?.name ?? r.practitionerId) : 'Any treating practitioner'], ['Booking action', r.bookingAction], ['Source policy', r.policySourceId],
    ].map(([key, value]) => `<div>${h(key)}: ${h(value)}</div>`).join('') + '</div>']),
    ...(data.carriedClaims ?? []).map((r: any) => ['Open claim carried', h(names.get(r.patientId) ?? r.patientId), h(`${r.file}, row ${r.row}`), h(`${r.sourceId} · ${r.patientControl} · ${money(r.balanceCents)} remaining`)]),
    ...data.insurance.map((p: any) => ['Insurance', h(names.get(p.patientId) ?? p.patientId), h(`${p.file}, row ${p.row}`), h(`${p.payer} · ${p.memberId}`)]),
  ], 'movein-records')
  const policies = (data.authorizationCarry?.policies ?? []).length ? '<h3>Carried policy mappings</h3>' + table(['Source policy', 'Patient and payer', 'Coverage and subscriber'], data.authorizationCarry.policies.map((p: any) => [
    h(p.sourceId), h(`${names.get(data.patients.find((patient: any) => patient.id === p.client_id)?.sourceId) ?? p.client_id} · ${(s.insurance?.payers ?? []).find((payer: any) => payer.id === p.payer_id)?.name ?? p.payer_id}`),
    [ ['Member ID', p.member_id], ['Group', p.group_number], ['Plan', p.plan_name], ['Priority', p.priority], ['Coverage', `${p.starts_on} to ${p.ends_on || 'Ongoing'}`],
      ['Patient sex', p.patient_sex], ['Address', `${p.address}, ${p.city}, ${p.state} ${p.postal_code}`], ['Relationship', p.relationship],
      ['Subscriber', p.relationship === '18' ? 'Self' : `${p.subscriber_first} ${p.subscriber_last}, ${p.subscriber_dob}, ${p.subscriber_sex}`],
    ].map(([key, value]) => `<div>${h(key)}: ${h(value || 'Not supplied')}</div>`).join(''),
  ]), 'movein-records') : ''
  const carry = hidden('bundleBase64', fileField(JSON.stringify(input))) + hidden('fingerprint', data.fingerprint)
  const acceptance = textarea('acceptanceReason', 'Reason for accepting differences or omitted columns (required if any remain)', input.acceptanceReason ?? '', 'maxlength="1000"')
  const approval = data.mappingPrepared
    ? `<label class="check"><input type="checkbox" name="mappingApproval" value="${h(data.mappingDigest)}" required><span>I approve this exact proposed mapping, including the listed omissions and reconciliation.</span></label><label class="check"><input type="checkbox" name="cutoverApproval" value="${h(data.fingerprint)}" required><span>I approve cutover and importing these reviewed records together.</span></label>`
    : '<label class="check"><input type="checkbox" name="confirm" required><span>I reviewed the rows, totals and omissions. Import these records together.</span></label>'
  const actions = `<button type="submit" formnovalidate formaction="/app/action?name=movein.prepare&amp;returnTo=%2Fapp%2Fimport">Check totals again</button>${errors ? '<p><strong>Fix the named errors in your files and upload again before applying.</strong></p>' : approval + '<button type="submit">Apply move-in</button>'}`
  return panel(`${label(data.provider)} preview`, (data.existingJob ? `<p><strong>This bundle was already ${h(data.existingJob.state)}. Applying it again changes nothing.</strong></p>` : '') + `<p>Nothing has been imported by this preview. Re-importing unchanged records adds no duplicates. ${(data.carriedClaims ?? []).length ? 'Carried receivables stay under retention custody and prevent undo of this bundle.' : (data.authorizationCarry?.authorizations ?? []).length ? 'Carried authorizations create native policies and prevent undo immediately. Retain the original records; corrections follow the reviewed retention process.' : 'Undo removes the whole bundle; new work or edits block undo to protect the record.'}</p>` + (diagnostics.length ? '<h3>Columns and rows to review</h3><ul>' + diagnostics.map(d => `<li>${h(d)}</li>`).join('') + '</ul>' : '') + mappingProposal(data) + (invoiceRows.length ? '<h3>Historical invoices to carry</h3>' + table(['Record', 'Original reference', 'Patient source ID', 'Issued', 'Billed', 'Remaining at cutover'], invoiceRows, 'movein-records') : '') + `<p>Appointment times are in ${h(zoneOf(s))}. Assigned practitioner and service apply to every appointment in this bundle.</p>` + counts + policies + `<form method="post" action="/app/action?name=${data.mappingPrepared ? 'movein.cutover' : 'movein.apply'}&amp;returnTo=%2Fapp%2Fimport">` + carry + totals(data, input) + differenceText + acceptance + actions + '</form>', 'full movein-preview')
}

function jobs(s: any, notice: any) {
  const data = result(notice)
  const last = data?.job?.provider ? `<p role="status"><strong>${h(label(data.job.provider))}: ${h(data.job.state)}.</strong> ${data.unchanged ? 'No records changed.' : ''}</p>` : ''
  return panel('Move-in history', last + (rows(s, 'moveinJobs').map(j => entry(`${label(j.provider)} · ${j.state}`, `<p>${stamp(s, j.created_at)}</p>` + form('movein.journal', '/app/import', hidden('jobId', j.id), 'View reconciliation', true) + (j.state === 'applied' ? ((j.report?.counts?.authorizations ?? 0) > 0 || (j.report?.counts?.claims ?? 0) > 0 ? '<p>Carried policies or receivables prevent undo. Retain the originals; corrections follow the reviewed retention process.</p>' : `<details><summary>Undo this move-in</summary><p>All imported records are removed together. Any later edit or dependent clinical work blocks undo.</p>${form('movein.undo', '/app/import', hidden('jobId', j.id) + '<label class="check"><input type="checkbox" required><span>Remove this entire move-in.</span></label>', 'Undo entire move-in', true)}</details>`) : ''))).join('') || empty('No bundle imports yet.')))
}

function savedReport(data: any) {
  const report = data?.job?.report, r = report?.reconciliation
  if (!r) return ''
  const body = [[h('Patients'), h(r.source.patients), h(r.planned.patients)]]
  for (const month of [...new Set([...Object.keys(r.source.appointmentsByMonth), ...Object.keys(r.planned.appointmentsByMonth)])].sort()) body.push([h('Appointments · ' + month), h(r.source.appointmentsByMonth[month] ?? 0), h(r.planned.appointmentsByMonth[month] ?? 0)])
  for (const patient of [...new Set([...Object.keys(r.source.balancesByPatient), ...Object.keys(r.planned.balancesByPatient)])].sort()) body.push([h('Open balance · ' + patient), h(money(r.source.balancesByPatient[patient] ?? 0)), h(money(r.planned.balancesByPatient[patient] ?? 0))])
  for (const [key, label] of [['documents', 'Historical documents'], ['insurance', 'Insurance policies'], ['invoices', 'Invoices'], ['authorizations', 'Carried authorizations'], ['claims', 'Carried open claims']]) body.push([h(label), h(r.source[key] ?? 0), h(r.planned[key] ?? 0)])
  const originals = data.job.provider === 'fusion' ? (report.migrationReport?.files ?? []).map((file: any, index: number) =>
    file.kind === 'patients' && /\.csv$/i.test(file.file) ? `<p><a href="/api/balm/movein/${h(data.job.id)}/source/${index}.csv">Download original ${h(file.file)}</a></p>` : '').join('') : ''
  return panel('Saved reconciliation', `<p>${h(label(data.job.provider))} · ${h(data.job.state)}. These are the totals reviewed at import.</p>` + table(['Total', 'Source / file', 'Balm at import'], body) + mappingProposal(report)
    + originals
    + `<p><strong>Owner acceptance:</strong> ${h(data.job.acceptance_reason || 'No differences accepted.')}</p>`
    + '<ul>' + (report.diagnostics ?? []).map((d: any) => `<li>${h(d.file || 'Import')}${d.row ? ', row ' + h(d.row) : ''}: ${h(d.message)}</li>`).join('')
    + (report.unmappedColumns ?? []).map((d: any) => `<li>${h(d.file)}: column ${h(d.column)} omitted</li>`).join('')
    + (report.unmappedRows ?? []).map((d: any) => `<li>${h(d.file)}, row ${h(d.row)}: ${h('This row could not be imported; see the explanation above.')}</li>`).join('') + '</ul>', 'full')
}

export function bundleMovein(s: any, notice: any) {
  return `<div class="movein"><h1>Move in</h1><p>Bring your patient list across from a supported export, check the preview, then import it. WebPT’s Scheduled Visits report can also bring visits onto the calendar. Keep your original charts and billing records. PDF and ZIP chart packages and payment history are not imported here. Reviewed conversion files can carry usable authorizations and open claims.</p>${preview(s, notice)}${savedReport(result(notice))}<div class="grid">${upload(s)}${jobs(s, notice)}</div></div>`
}
