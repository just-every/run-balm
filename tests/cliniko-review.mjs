import assert from 'node:assert/strict'

export async function clinikoReview(h, t) {
  await h.finishSetup()
  await h.cmd('settings.save', { clinicName: 'Review clinic', timeZone: 'America/Chicago', taxId: '12-3456789', address: '1 Example Ave' })
  for (const name of ['Avery', 'Morgan']) await h.cmd('staff.save', { name, email: name.toLowerCase() + '@example.com', role: 'practitioner' })
  await h.cmd('service.save', { name: 'Therapy', durationMinutes: 45, priceCents: 10000 })
  const room = await h.cmd('room.save', { name: 'Office' })
  const file = (kind, csv) => ({ kind, name: kind + '.csv', csv })
  const patients = file('patients', 'Patient ID,First Name,Last Name,PhoneMobile\n101,Test,Patient,')
  const invoice = 'Invoice ID,Patient ID,Issue Date,Invoice Amount,Outstanding,Status'
  const paid = '201,101,04/12/2023,10.25,0,Paid'
  const balances = file('balances', 'Patient ID,Balance\n101,0')
  const preview = (...files) => h.cmd('movein.preview', { provider: 'cliniko', files })
  const slotHeaders = 'Start Time,End Time,Group Appointment,Practitioner,Practitioner ID,Appointment Type,Appointment Type ID,Business,Business ID'
  const slot = (name, id, hour) => `2032-01-01 ${hour}:00:00 -0600,2032-01-01 ${hour}:45:00 -0600,FALSE,${name},${id},Therapy,51,Office,61`
  function visits(slots, flags = '', flagValues = '') {
    return [file('calendar', ['Appointment ID,' + slotHeaders, ...slots.map((s, i) => (301 + i) + ',' + s)].join('\n')),
      file('attendees', ['ID,Appointment ID,Patient ID,' + slotHeaders + ',Arrived' + flags,
        ...slots.map((s, i) => [401 + i, 301 + i, 101, s, 'FALSE' + flagValues].join(','))].join('\n'))]
  }

  await t.test('published agent schema accepts both scheduling files', async () => {
    const spec = (await h.send('/api/balm/agent/openapi.json')).value
    const schema = spec.paths['/api/balm/agent/command'].post.requestBody.content['application/json'].schema
    for (const f of visits([])) assert.ok(schema.properties.input.properties.files.items.properties.kind.enum.includes(f.kind), f.kind)
  })
  await t.test('agent omissions point to the file position supplied by its caller', async () => {
    const key = await h.cmd('agent.create', { label: 'File references', scopes: ['migration.prepare'] })
    const [calendar, attendees] = visits([slot('Absent', 41, '10')])
    const files = [attendees, patients, calendar]
    const agent = await h.send('/api/balm/agent/command', { name: 'movein.prepare', input: { provider: 'cliniko', files } }, '', { authorization: 'Bearer ' + key.token })
    assert.equal(agent.status, 200)
    const report = agent.value.result.migrationReport
    assert.deepEqual(report.files.map(f => f.kind), files.map(f => f.kind))
    assert.equal(files[report.unmappedRecords.find(r => r.reason === 'cliniko_visit_mapping').sourceFile - 1].kind, 'attendees')
  })
  await t.test('an explicit foreign currency cannot be carried into USD history', async () => {
    const p = await preview(patients, file('invoices', invoice + ',Currency\n' + paid + ',EUR'), balances)
    assert.equal(p.canApply, false)
    assert.equal(p.counts.invoices, 0)
  })
  await t.test('the USD control cannot be supplied in another currency', async () => {
    const p = await preview(patients, file('invoices', invoice + '\n' + paid),
      file('balances', 'Patient ID,Balance,Currency Code\n101,0,CAD'))
    assert.equal(p.canApply, false)
    assert.equal(p.counts.balances, 0)
  })
  await t.test('ambiguous native invoice dates identify the affected row before approval', async () => {
    const p = await preview(patients, file('invoices', invoice + '\n' + paid), balances)
    assert.equal(p.carriedInvoices[0].issuedOn, '2023-04-12')
    assert.ok(p.diagnostics.some(d => d.code === 'ambiguous_date' && d.file === 'invoices.csv' && d.row === 2))
  })
  await t.test('one source practitioner cannot grant chart access to two destination staff', async () => {
    const p = await preview(patients, ...visits([slot('Avery', 41, '10'), slot('Morgan', 41, '12')]))
    assert.equal(p.counts.appointments, 0)
    for (const f of p.migrationReport.nativeFiles.filter(f => f.kind !== 'patients')) assert.equal(f.omitted, 2)
  })
  await t.test('contradictory attendance states block review', async () => {
    const p = await preview(patients, ...visits([slot('Avery', 41, '10')], ',Cancelled,Did Not Arrive', ',TRUE,TRUE'))
    assert.equal(p.canApply, false)
    assert.equal(p.counts.appointments, 0)
  })
  await t.test('a missing optional policy leaves its patient in the carried count', async () => {
    const p = await preview(file('patients', 'Patient ID,First Name,Last Name,PhoneMobile,Primary Insurance\n101,Test,Patient,,Payer'))
    assert.equal(p.counts.insurance, 0)
    assert.equal(p.migrationReport.nativeFiles[0].planned, p.counts.patients)
    assert.ok(p.migrationReport.unmappedRecords.some(r => r.reason === 'incomplete_insurance'))
  })
  await t.test('native and conversion invoice IDs must be unique across the upload', async () => {
    const p = await preview(patients, { ...file('invoices', 'Source ID,Patient ID,Reference,Issued On,Billed,Balance\n201,101,Original,2023-04-12,10.25,0'), name: 'conversion.csv' },
      file('invoices', invoice + '\n' + paid), balances)
    assert.equal(p.canApply, false)
  })
  await t.test('unused native columns cannot appear as mapped conversion fields', async () => {
    const p = await preview(patients, file('invoices', invoice + ',Reference\n' + paid + ',UNUSED'), balances)
    assert.equal(p.carriedInvoices[0].reference, '201')
    assert.equal(p.migrationReport.fields.find(f => f.column === 'Reference').target, null)
  })
  await t.test('review warns before two clinicians share an occupied destination room', async () => {
    const p = await preview(patients, ...visits([slot('Avery', 41, '10'), slot('Morgan', 42, '10')]))
    assert.ok(p.diagnostics.some(d => d.code === 'imported_room_overlap' && d.row === 3))
    assert.equal(p.canApply, false)
  })
  await t.test('the receipt counts patient rows even when a source header is invalid', async () => {
    const p = await preview(file('patients', 'Patient ID,First Name,Last Name,PhoneMobile,Patient ID\n101,Test,Patient,,101'))
    assert.equal(p.canApply, false)
    assert.deepEqual(p.migrationReport.nativeFiles, [{ file: 'patients.csv', kind: 'patients', in: 1, planned: 0, omitted: 1 }])
  })
  await t.test('both command doors accept a CSV within the documented 20 MB file limit', async () => {
    const key = await h.cmd('agent.create', { label: 'Size check', scopes: ['migration.prepare'] })
    const input = { provider: 'cliniko', files: [file('patients', patients.csv.replace('PhoneMobile', 'PhoneMobile,Extra') + ',' + 'x'.repeat(7_110_000))] }
    const body = { name: 'movein.prepare', input }
    const agent = await h.send('/api/balm/agent/command', body, '', { authorization: 'Bearer ' + key.token })
    const owner = await h.send('/api/balm/command', body, h.owner)
    assert.deepEqual([agent.status, owner.status], [200, 200])
    assert.equal(agent.value.result.counts.patients, 1)
    assert.equal(owner.value.result.canApply, true)
  })
  await t.test('the reviewed bundle counts calendar and omitted source rows toward its limit', async () => {
    const header = 'Appointment ID,' + slotHeaders + ',Archived?'
    const row = ',,,,,,,,,,Archived'
    const csv = [header, ...Array.from({ length: 50_000 }, (_, i) => (i + 1) + row)].join('\n')
    const key = await h.cmd('agent.create', { label: 'Source counts', scopes: ['migration.prepare'] })
    const result = await h.send('/api/balm/agent/command', { name: 'movein.prepare', input: { provider: 'cliniko', files: [patients, file('calendar', csv)] } }, '', { authorization: 'Bearer ' + key.token })
    assert.equal(result.status, 200)
    assert.ok(result.value.result.diagnostics.some(d => d.code === 'too_many_records'))
    assert.equal(result.value.result.canApply, false)
  })
  await t.test('the owner can inspect the destination for each visit before approval', async () => {
    const fields = { provider: 'cliniko' }
    for (const f of [patients, ...visits([slot('Avery', 41, '10')])]) {
      fields[f.kind] = f.csv
      fields[f.kind + 'Name'] = f.name
    }
    const page = await h.form('/app/action?name=movein.prepare&returnTo=%2Fapp%2Fimport', fields, h.owner)
    assert.equal(page.status, 200)
    const row = page.text.split('<tr>').find(r => r.startsWith('<td data-label="Record">Appointment</td>'))
    assert.ok(row)
    const cells = row.slice(0, row.indexOf('</tr>'))
    for (const value of ['Avery', 'Therapy', 'Office', '2032-01-01T16:45:00.000Z']) assert.ok(cells.includes(value), value)
    const original = JSON.parse(Buffer.from(page.text.match(/name="bundleBase64" value="([^"]+)"/)[1], 'base64'))
    assert.deepEqual(original.files.map(f => f.csv).sort(), [fields.patients, fields.calendar, fields.attendees].sort())
    for (const f of original.files) assert.equal(original[f.kind], undefined, 'the reviewed upload contains each CSV only once')
  })
  await t.test('saved originals preserve a non-BMP character at a chunk boundary', async () => {
    const prefix = 'Patient ID,First Name,Last Name,Extra\n102,Chunk,Patient,'
    const name = 'unicode.csv'
    const start = JSON.stringify({ bundle: { provider: 'cliniko', files: [{ kind: 'patients', name, csv: prefix }] } }).indexOf(prefix.slice(0, 10))
    const csv = prefix + 'x'.repeat(99_999 - start - JSON.stringify(prefix).slice(1, -1).length) + '🩺' + 'x'.repeat(110_000)
    const input = { provider: 'cliniko', files: [{ kind: 'patients', name, csv }] }
    const p = await h.cmd('movein.prepare', input)
    const receipt = await h.cmd('movein.cutover', { ...input, fingerprint: p.fingerprint, cutoverApproval: p.fingerprint, mappingApproval: p.mappingDigest, acceptanceReason: 'Reviewed omitted field.' })
    const parts = await h.db.prepare("SELECT data FROM bm_movein_payloads WHERE job_id=? AND kind='source' ORDER BY part").bind(receipt.job.id).all()
    const archived = JSON.parse(parts.results.map(r => r.data).join('')).bundle.files[0].csv
    assert.ok(csv === archived, 'original CSV bytes changed in storage')
  })
  await t.test('replay returns the committed receipt after a room is renamed', async () => {
    const input = { provider: 'cliniko', files: [patients, ...visits([slot('Avery', 41, '10')]), balances] }
    const p = await h.cmd('movein.prepare', input)
    const accepted = { ...input, fingerprint: p.fingerprint, cutoverApproval: p.fingerprint, mappingApproval: p.mappingDigest, acceptanceReason: 'Reviewed the original source.' }
    const receipt = await h.cmd('movein.cutover', accepted)
    const occupied = await preview(file('patients', patients.csv.replace('101,Test', '103,Other')), ...visits([slot('Morgan', 42, '10')]).map(f => ({ ...f, csv: f.csv.replaceAll('301,', '311,').replaceAll(',101,', ',103,') })))
    assert.equal(occupied.canApply, false)
    assert.ok(occupied.diagnostics.some(d => d.code === 'imported_room_overlap' && d.row === 2))
    await h.cmd('room.save', { id: room.id, name: 'New office' })
    assert.deepEqual(await h.cmd('movein.cutover', accepted), receipt)
    assert.deepEqual(await h.cmd('movein.cutover', { ...accepted, files: [...accepted.files].reverse() }), receipt)
    await h.cmd('movein.cutover', { ...accepted, expectedTotals: { patients: 9 } }, h.owner, 409)
    await h.cmd('movein.cutover', { ...accepted, mappingApproval: 'different' }, h.owner, 409)
    const changed = { ...accepted, files: [{ ...patients, csv: patients.csv.replace('Test', 'Changed') }, ...input.files.slice(1)] }
    await h.cmd('movein.cutover', changed, h.owner, 409)
    assert.equal((await h.state()).clients.filter(c => c.first_name === 'Test').length, 1)
  })
}
