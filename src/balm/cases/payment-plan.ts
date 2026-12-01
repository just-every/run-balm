import { one, sha256 } from '../domain/model'
import { ledger } from '../payments/ledger'
import { MAX_PLAN_CHARGE_CENTS, MIN_PLAN_CHARGE_CENTS } from '../payments/plan-balance'

export const stalePaymentPlanDraft = 'The payment plan draft is no longer current.'

// Posted activity invalidates a draft even when offsetting entries leave the same balance.
export const paymentPlanRevisionSql = `(SELECT COALESCE(MAX(sequence),0) FROM bm_audit WHERE client_id=? AND
  (action IN ('invoice.approved','invoice.voided','payment.recorded','payment.refund_confirmed',
    'account_entry.posted','insurance.remittance_posted','insurance.cob_patient_billing_decided',
    'payment_plan.authorized') OR action GLOB 'payment.*_succeeded'))`

export async function paymentPlanRevision(db: D1Database, clientId: string) {
  return (await one<{ revision: number }>(db, `SELECT ${paymentPlanRevisionSql} AS revision`, clientId))!.revision
}

/** A proposal for the patient account's posted balance. Each installment is its own charge cap. */
export async function proposePaymentPlan(caseId: string, clientId: string, balanceCents: number, revision: number) {
  const monthlyCents = Math.ceil(balanceCents / 2)
  const finalCents = balanceCents - monthlyCents
  if (finalCents < MIN_PLAN_CHARGE_CENTS || monthlyCents > MAX_PLAN_CHARGE_CENTS) return null
  const digest = await sha256(JSON.stringify([caseId, clientId, balanceCents, monthlyCents, finalCents, revision]))
  return {
    caseId, digest, balanceCents, installments: [monthlyCents, finalCents] as const,
    citation: { href: `/app/clients/${clientId}#billing` },
    href: `/app/clients/${clientId}?casePlan=${caseId}&planDraft=${digest}#payment-plans`,
  }
}

export type PaymentPlanDraft = NonNullable<Awaited<ReturnType<typeof proposePaymentPlan>>>

export const paymentPlanCaseSql = `EXISTS(SELECT 1 FROM bm_referrals r JOIN bm_clients c ON c.id=r.client_id
  WHERE r.id=? AND r.client_id=? AND c.erased_at IS NULL)`

/** Rebuild the proposal for this patient in the current clinic. The link supplies no financial terms. */
export async function currentPaymentPlanDraft(db: D1Database, clientId: string, caseId: unknown, digest: unknown, postedBalanceCents?: number) {
  if (typeof caseId !== 'string' || !/^[\w-]{1,100}$/.test(caseId) || typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) return null
  const source = await one<{ revision: number }>(db, `SELECT ${paymentPlanRevisionSql} AS revision WHERE ${paymentPlanCaseSql}`, clientId, caseId, clientId)
  if (!source) return null
  const draft = await proposePaymentPlan(caseId, clientId, postedBalanceCents ?? (await ledger(db, clientId)).patientBalanceCents, source.revision)
  return draft?.digest === digest ? { draft, revision: source.revision } : null
}
