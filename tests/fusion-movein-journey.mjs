import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { run } from './harness.mjs'

export async function fusionMoveIn(h) {
  await h.finishSetup()
  await h.cmd('settings.save', { clinicName: 'Cedar Sound Therapy', timeZone: 'America/Los_Angeles' })
  const filename = 'Patients.csv'
  const fixture = await readFile('tests/fixtures/movein/fusion-insights-patients.csv', 'utf8')
  const lines = fixture.trimEnd().split('\n')
  const submission = csv => ({ provider: 'fusion', files: [{ kind: 'patients', name: filename, csv }] })
  const reason = 'Compared the roster and original payer references in Fusion.'

  const duplicate = submission(fixture)
  const duplicatePreview = await h.cmd('movein.preview', duplicate)
  assert.equal(duplicatePreview.canApply, false)
  assert.ok(duplicatePreview.diagnostics.some(d => d.file === filename && d.row === 16 && /same patient/.test(d.message)))
  await h.cmd('movein.apply', { ...duplicate, fingerprint: duplicatePreview.fingerprint, acceptanceReason: reason }, h.owner, 409)

  const invalid = submission(lines.slice(0, -1).join('\n')
    .replace('02/29/1992', '02/29/1993')
    .replace('Okafor,000744,', 'Okafor,,'))
  const invalidPreview = await h.cmd('movein.preview', invalid)
  assert.equal(invalidPreview.canApply, false)
  assert.ok(invalidPreview.diagnostics.some(d => d.row === 3 && d.column === 'Patient Birthdate' && /calendar date/.test(d.message)))
  assert.ok(invalidPreview.diagnostics.some(d => d.row === 5 && d.column === 'Medical Record' && /Medical Record number or a Patient Birthdate/.test(d.message)))
  assert.equal((await h.state()).clients.length, 0)

  const csv = '\uFEFF' + lines.slice(0, -1).join('\r\n') + '\r\n'
  const input = submission(csv)
  const preview = await h.cmd('movein.preview', input)
  assert.equal(preview.canApply, true, JSON.stringify(preview.diagnostics))
  assert.equal(preview.counts.patients, 14)
  assert.equal(preview.counts.insurance, 2)
  assert.deepEqual(preview.reconciliation.mismatches, [{ metric: 'insurance', source: 4, planned: 2 }])
  assert.ok(preview.diagnostics.some(d => d.code === 'ambiguous_date' && d.row === 2))
  assert.deepEqual(preview.diagnostics.filter(d => d.code === 'incomplete_insurance').map(d => [d.row, d.column]), [[4, 'Primary Payer'], [5, 'Primary Insured ID']])
  const [patient, commaName, noNumber, noBirthdate] = preview.patients
  assert.equal(patient.sourceId, '000741')
  assert.equal(commaName.lastName, 'Lee, Jr.')
  assert.equal(commaName.dateOfBirth, '1992-02-29')
  assert.match(noNumber.sourceId, /^derived:/)
  assert.equal(noNumber.dateOfBirth, '2016-11-24')
  assert.equal(noBirthdate.dateOfBirth, null)
  assert.deepEqual(preview.unmappedColumns.map(c => c.column), ['Patient Status', 'Primary Contact Email', 'Primary Contact Cell #'])
  assert.equal(preview.migrationReport.fields.find(f => f.column === 'Medical Record').target, 'sourceId')
  assert.equal(preview.migrationReport.fields.find(f => f.column === 'Primary Contact Email').target, null)
  assert.deepEqual(preview.migrationReport.unmappedRecords.map(r => [r.row, r.reason, r.blocking]), [
    [4, 'incomplete_insurance', false], [5, 'incomplete_insurance', false],
  ])

  const page = await h.send('/app/import', undefined, h.owner)
  assert.ok(/<option value="fusion"\s*>Ensora Fusion<\/option>/.test(page.text), 'Move in offers Ensora Fusion')
  assert.ok(page.text.includes('Ensora Fusion — Patients'), 'Move in explains how to download the report')
  const body = new FormData()
  body.set('provider', 'fusion')
  body.set('patients', new File([csv], filename, { type: 'text/csv' }))
  const upload = new Request(h.origin + '/app/action?name=movein.prepare&returnTo=%2Fapp%2Fimport', {
    method: 'POST', headers: { origin: h.origin, cookie: h.owner }, body,
  })
  const response = await h.mf.dispatchFetch(upload.url, { method: 'POST', headers: Object.fromEntries(upload.headers), body: await upload.arrayBuffer() })
  const html = await response.text()
  assert.equal(response.status, 200, html)
  assert.ok(html.includes('Ensora Fusion preview'), 'The page previews the uploaded Fusion report')
  const reviewFields = Object.fromEntries(['bundleBase64', 'fingerprint', 'mappingApproval', 'cutoverApproval'].map(name => [
    name, html.match(new RegExp(`name="${name}" value="([^"]+)"`))?.[1],
  ]))
  assert.ok(Object.values(reviewFields).every(Boolean))
  const cutover = '/app/action?name=movein.cutover&returnTo=%2Fapp%2Fimport'
  const totals = { expectedPatients: '14', expectedDocuments: '0', expectedInsurance: '4', expectedInvoices: '0', expectedAuthorizations: '0', expectedClaims: '0' }
  const refused = await h.form(cutover, { ...reviewFields, ...totals }, h.owner)
  assert.equal(refused.status, 409, refused.text)
  const apply = await h.form(cutover, { ...reviewFields, ...totals, acceptanceReason: reason }, h.owner)
  assert.equal(apply.status, 200, apply.text)
  const state = await h.state()
  assert.equal(state.clients.length, 14)
  assert.equal(state.moveinJobs.length, 1)
  const [job] = state.moveinJobs
  assert.equal(job.provider, 'fusion')
  assert.equal(job.state, 'applied')
  const originalPath = '/api/balm/movein/' + job.id + '/source/0.csv'
  const saved = await h.form('/app/action?name=movein.journal&returnTo=%2Fapp%2Fimport', { jobId: job.id }, h.owner)
  assert.ok(saved.text.includes(`href="${originalPath}"`))
  const original = await h.mf.dispatchFetch(h.origin + originalPath, { headers: { cookie: h.owner } })
  assert.equal(original.status, 200)
  assert.equal(original.headers.get('cache-control'), 'no-store')
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), Buffer.from(csv))
  const reception = await h.staff('Rosa', 'reception')
  assert.equal((await h.send(originalPath, undefined, reception.cookie)).status, 403)
  const patientPath = '/api/balm/clients/' + patient.id
  const chart = await h.send(patientPath, undefined, h.owner)
  assert.equal(chart.status, 200, chart.text)
  const { first_name, last_name, date_of_birth, email, phone } = chart.value.client
  assert.deepEqual([first_name, last_name, date_of_birth, email, phone], ['María "Luz"', 'O’Neill', '1988-04-12', null, null])
  assert.deepEqual(chart.value.imported.insurance.map(p => [p.payer, p.member_id]), [['Harbor Health, PPO', 'SYNTH-M741']])
  const repeat = await h.cmd('movein.cutover', { ...input, ...reviewFields, acceptanceReason: reason })
  assert.equal(repeat.job.id, job.id)
  const repeated = await h.state()
  assert.equal(repeated.clients.length, 14)
  assert.equal(repeated.moveinJobs.length, 1)

  const changedDemographics = submission(lines[0] + '\n' + lines[1].replace('4/12/1988', '4/12/1989') + '\n')
  const conflict = await h.cmd('movein.preview', changedDemographics)
  assert.equal(conflict.canApply, false)
  assert.ok(conflict.diagnostics.some(d => d.code === 'existing_patient' && d.row === 2))
  await h.cmd('movein.apply', { ...changedDemographics, fingerprint: conflict.fingerprint, acceptanceReason: reason }, h.owner, 409)

  // Balm uses a separate Worker and D1 database per clinic.
  await run(async other => {
    await other.cmd('settings.save', { clinicName: 'Other Therapy', timeZone: 'America/Los_Angeles' })
    assert.equal((await other.send(patientPath, undefined, other.owner)).status, 404)
    assert.equal((await other.send(originalPath, undefined, other.owner)).status, 404)
    await other.cmd('movein.journal', { jobId: job.id }, other.owner, 404)
    const refusal = await other.cmd('movein.cutover', { ...input, ...reviewFields, acceptanceReason: reason }, other.owner, 409)
    assert.equal(refusal.code, 'mapping_preparation_required')
    assert.equal((await other.state()).clients.length, 0)

    const own = submission(lines[0] + '\n' + lines[1].replace(/"María ""Luz"""/, 'Nadia').replace(',Active,', ',Active' + ' '.repeat(210_000) + ',') + '\n')
    const otherPreview = await other.cmd('movein.preview', own)
    assert.equal(otherPreview.patients[0].id, patient.id)
    const otherJob = await other.cmd('movein.apply', { ...own, fingerprint: otherPreview.fingerprint, acceptanceReason: reason })
    assert.notEqual(otherJob.job.id, job.id)
    const otherOriginal = await other.send('/api/balm/movein/' + otherJob.job.id + '/source/0.csv', undefined, other.owner)
    assert.equal(otherOriginal.status, 200)
    assert.equal(otherOriginal.text, own.files[0].csv)
    assert.equal((await other.state()).clients[0].first_name, 'Nadia')
    assert.equal((await h.state()).clients.find(c => c.id === patient.id).first_name, 'María "Luz"')
    await h.cmd('movein.journal', { jobId: otherJob.job.id }, h.owner, 404)
  }, { auth: { OWNER_EMAIL: 'other-owner@clinic.example' } })

  const undone = await h.cmd('movein.undo', { jobId: job.id })
  assert.equal(undone.job.state, 'undone')
  assert.equal((await h.state()).clients.length, 0)
  assert.equal((await h.send(originalPath, undefined, h.owner)).status, 200)
}
