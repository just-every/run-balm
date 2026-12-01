import type { Bindings } from '../../auth.server'
import { bookedIntake } from '../domain/intake-requests'
import { advanceOffers, offerFreedSlots, recordDelivery, type OfferMail } from '../domain/waitlist'
import { sendVisitChange } from '../mail/changes'
import { sendBooked, sendCanceled, sendIntake, sendOffer } from '../mail-out'

async function deliverOffers(env: Bindings, offers: OfferMail[]) {
  for (const offer of offers) await recordDelivery(env.DB, offer.offerId, offer.entryId, 'delivery', await sendOffer(env, offer))
  return { offered: new Set(offers.map(o => o.offerId)).size, people: offers.length }
}
export async function progressWaitlistOffers(env: Bindings, offerIds?: string[]) {
  return deliverOffers(env, await advanceOffers(env.DB, offerIds))
}
export async function freedVisitOffers(env: Bindings, ids: string[]) {
  return deliverOffers(env, await offerFreedSlots(env.DB, ids))
}
export async function movedVisitNotice(env: Bindings, id: string, offerId?: string) {
  const mail = await sendVisitChange(env, [id], 'moved')
  const waitlist = offerId ? await progressWaitlistOffers(env, [offerId]) : { offered: 0, people: 0 }
  return { mail, waitlist }
}
export async function patientBookedNotice(env: Bindings, booked: {clientId:string;appointmentId:string;startAt:string;token:string}) {
  const ids = [booked.appointmentId]
  const intake = await bookedIntake(env.DB, booked.clientId, booked.appointmentId, booked.startAt, ids)
  return intake === 'ask' ? sendIntake(env, booked.clientId, booked.token, booked.startAt, undefined, ids) : sendBooked(env, booked.clientId, booked.startAt, 1, ids)
}
export async function patientCancelledNotice(env: Bindings, id: string) {
  const mail = await sendCanceled(env, [id])
  await freedVisitOffers(env, [id])
  return mail
}
