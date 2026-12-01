import { one, sha256 } from '../domain/model'
import { ledger } from '../payments/ledger'
import { MAX_PLAN_CHARGE_CENTS, MIN_PLAN_CHARGE_CENTS } from '../payments/plan-balance'

export const stalePaymentPlanDraft = 'The payment plan draft is no longer current. Open Cases for a fresh proposal.'

/** A proposal for the patient account's posted balance. The card runner caps the last charge at what is left. */
export async function proposePaymentPlan(caseId: string, clientId: string, balanceCents: number) {
  const monthlyCents = Math.ceil(balanceCents / 2)
  const finalCents = balanceCents - monthlyCents
  if (finalCents < MIN_PLAN_CHARGE_CENTS || monthlyCents > MAX_PLAN_CHARGE_CENTS) return null
  const digest = await sha256(JSON.stringify([caseId, clientId, balanceCents, monthlyCents, finalCents]))
  return {
    caseId, digest, balanceCents, installments: [monthlyCents, finalCents] as const,
    citation: { href: `/app/clients/${clientId}#billing` },
    href: `/app/clients/${clientId}?casePlan=${caseId}&planDraft=${digest}#payment-plans`,
  }
}

export type PaymentPlanDraft = NonNullable<Awaited<ReturnType<typeof proposePaymentPlan>>>

/** Rebuild the proposal for this patient in the current clinic. The link supplies no financial terms. */
export async function currentPaymentPlanDraft(db: D1Database, clientId: string, caseId: unknown, digest: unknown, postedBalanceCents?: number) {
  if (typeof caseId !== 'string' || !/^[\w-]{1,100}$/.test(caseId) || typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) return null
  const referral = await one(db, 'SELECT id FROM bm_referrals WHERE id=? AND client_id=?', caseId, clientId)
  if (!referral) return null
  const draft = await proposePaymentPlan(caseId, clientId, postedBalanceCents ?? (await ledger(db, clientId)).patientBalanceCents)
  return draft?.digest === digest ? draft : null
}
