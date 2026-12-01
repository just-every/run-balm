// Synthetic originals for chart upload/download and archive journeys.
import { clinic, pastVisit, visitDate } from './clinic.mjs'

export const chartPhoto = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jEAAAAABJRU5ErkJggg=='

/** A valid, one-page synthetic fax scan PDF, with its own cross-reference table. */
export function mriReport(title='MRI report - Marisol Diaz', description='Faxed report filed by the clinic. Right knee: no acute ligament tear.') {
  const stream=`BT /F1 14 Tf 50 740 Td (${title}) Tj 0 -24 Td /F1 11 Tf (${description}) Tj 0 -20 Td (Synthetic report for product testing only.) Tj ET`
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`]
  let body='%PDF-1.4\n';const offsets=[0]
  for(const [i,object]of objects.entries()){offsets.push(Buffer.byteLength(body));body+=`${i+1} 0 obj\n${object}\nendobj\n`}
  const xref=Buffer.byteLength(body)
  body+=`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(body)
}
export const mriUpload = (clientId,date) => ({clientId,title:'Faxed right knee MRI report',documentType:'imaging',documentDate:date,searchText:'MRI right knee. No acute ligament tear. Uploaded fax scan; no fax provider verification.',attachmentName:'knee-MRI-report.pdf',attachment:'data:application/pdf;base64,'+mriReport().toString('base64')})

export async function signedPlanFixture(h, names) {
  await h.finishSetup()
  const { service, practitioners } = await clinic(h, names)
  const [author] = practitioners
  const patient = await h.cmd('client.save', { firstName: 'Lena', lastName: 'Park' })
  const episode = await h.cmd('episode.open', { clientId: patient.id, title: 'Left knee', start: 'direct_access' })
  const visit = await pastVisit(h, patient.id, author, service.id, h.owner, 8, { episodeId: episode.id })
  await h.cmd('appointment.attend', { id: visit })
  const draft = { clientId: patient.id, episodeId: episode.id, diagnoses: 'M25.562', shortTermGoals: 'Walk stairs', longTermGoals: 'Return to running',
    frequencyPerWeek: 2, durationWeeks: 6, interventions: 'Therapeutic exercise', startDate: await visitDate(h, visit),
    physicianName: 'Dr Anika Patel', physicianEmail: 'physician@clinic.example', signature: names?.[0] ?? 'Priya', credentials: 'PT', attest: true }
  const plan = await h.cmd('plan.send', draft, author.cookie)
  await h.cmd('episode.close', { id: episode.id })
  const original = mriReport('Returned signed plan of care', 'Synthetic physician signature by Anika Patel.')
  const fields = { clientId: patient.id, id: plan.id, episodeId: episode.id, name: 'Anika Patel', credentials: 'MD', npi: '1234567893',
    signedOn: new Date(Date.now() - 86400_000).toISOString().slice(0, 10), attest: 'on' }
  const attachmentName = 'signed-knee-plan.pdf'
  return { patient, episode, plan, draft, fields, practitioners, service, original, attachmentName,
    upload: { ...fields, attachmentName, attachment: 'data:application/pdf;base64,' + original.toString('base64') } }
}
