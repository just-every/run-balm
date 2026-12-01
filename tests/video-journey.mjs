/** Document an attended video visit and prepare its professional claim through the product. */
export async function prepareVideoClaim(h, appointmentId, patient, clinician) {
  const year = new Date().getUTCFullYear()
  await h.cmd('insurance.settings.save', { billingNpi: '1234567893', taxId: '123456789', address: '100 Main St', city: 'Austin', state: 'TX', postalCode: '78701', senderId: 'BALMTEST', contactName: 'Jordan Clinic', contactPhone: '5125550100' })
  const payer = await h.cmd('insurance.payer.save', { name: 'Synthetic commercial payer', payerId: '60054', receiverId: 'PAYER', unitMethod: 'cms', videoModifier: '95', fees: [{ code: '97110', cents: 9500 }] })
  await h.cmd('insurance.enrollment.save', { payerId: payer.id, practitionerId: clinician.id, taxonomy: '225100000X', active: true })
  const policy = await h.cmd('insurance.policy.save', { clientId: patient.id, payerId: payer.id, memberId: 'MEMBER123', relationship: '18', patientSex: 'F', address: '200 Oak St', city: 'Austin', state: 'TX', postalCode: '78701', startsOn: `${year - 1}-01-01`, endsOn: `${year + 1}-12-31` })
  await h.cmd('appointment.attend', { id: appointmentId }, clinician.cookie)
  const note = await h.cmd('note.write', { clientId: patient.id, appointmentId, body: 'Synthetic video visit with knee strengthening.', charges: [{ code: '97110', minutes: 15 }] }, clinician.cookie)
  await h.cmd('note.sign', { id: note.id, revision: 1, signature: 'Priya Shah', attest: true }, clinician.cookie)
  await h.cmd('pay.codes.save', { appointmentId, icd10: 'M25.561' })
  const invoice = await h.cmd('invoice.prepare', { appointmentId })
  await h.cmd('invoice.approve', { id: invoice.id })
  const claim = await h.cmd('insurance.claim.prepare', { appointmentId, policyId: policy.id })
  const batch = await h.cmd('insurance.batch.prepare', { claimIds: [claim.id] })
  return { claim, payerId: payer.id, url: '/api/balm/insurance/837P/' + batch.id }
}
