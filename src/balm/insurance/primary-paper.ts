import { audit, commit, guard, id, insist, integer, now, one, stmt, text, type Actor, type Data } from '../domain/model'
import { biller } from '../domain/role-access'
import { claimFor, clientGuard, insuranceActor, yes } from './access'
import { refreshClaimFacts } from './claims'
import { cms1500, cms1500Response, supportsPrimaryPaper } from './cms1500'
import { stageForClaim } from './cob-stages'
import { claimFactGuards } from './fences'
import { payerAuthority } from './manual-payers'
import { scrubClaim } from './scrub'
import type { ClaimSnapshot } from './types'

async function primaryPaperClaim(db: D1Database, initial: Actor, key: unknown) {
  const who = await insuranceActor(db, initial, true)
  insist(who.role === 'owner' || biller(who), 'paper_claim_requires_biller_or_owner', 403)
  const claim = await claimFor(db, who, key), facts = JSON.parse(claim.snapshot) as ClaimSnapshot
  const stage = await stageForClaim(db, claim)
  insist(claim.status === 'ready' && stage?.priority === 1 && stage.state === 'unsent' &&
    stage.claim_id === claim.id && supportsPrimaryPaper(facts), 'paper_claim_needs_ready_primary_professional_claim_with_at_most_six_lines', 409)
  return { who, claim, facts }
}

export async function printPrimaryPaper(db: D1Database, initial: Actor, key: string) {
  const { who, claim, facts } = await primaryPaperClaim(db, initial, key)
  const fresh = await refreshClaimFacts(db, who, claim)
  insist(JSON.stringify(fresh) === JSON.stringify(facts) && !scrubClaim(facts).length, 'refresh_and_review_claim_before_printing', 409)
  const coverage = `EXISTS(SELECT 1 FROM bm_policies WHERE client_id=? AND id<>?
    AND starts_on<=? AND (ends_on='' OR ends_on IS NULL OR ends_on>=?))`
  const coverageArgs = [claim.client_id, claim.policy_id, claim.service_date, claim.service_date]
  const other = (await one(db, `SELECT ${coverage} AS present`, ...coverageArgs))!.present
  const body = cms1500(facts, claim.id, { otherCoverage: Boolean(other) })
  const at = now()
  await commit(db, who, [
    payerAuthority(db, who),
    ...claimFactGuards(db, claim, facts),
    guard(db, `${coverage}=?`, ...coverageArgs, other),
    guard(db, "EXISTS(SELECT 1 FROM bm_claims WHERE id=? AND version=? AND status='ready')", claim.id, claim.version),
    guard(db, "EXISTS(SELECT 1 FROM bm_cob_stages WHERE invoice_id=? AND policy_id=? AND claim_id=? AND priority=1 AND state='unsent')", claim.invoice_id, claim.policy_id, claim.id),
    // Keep a receipt for this revision. Reopening the overlay still audits access.
    stmt(db, `INSERT INTO bm_claim_events(id,claim_id,kind,detail,created_at)
      SELECT ?,?,'primary_paper_previewed',?,? WHERE NOT EXISTS(SELECT 1 FROM bm_claim_events
        WHERE claim_id=? AND kind='primary_paper_previewed' AND json_extract(detail,'$.claimVersion')=?)`,
      id(), claim.id, JSON.stringify({ claimVersion: claim.version }), at, claim.id, claim.version),
    audit(db, who, 'insurance.primary_paper_previewed', claim.client_id, claim.id)
  ])
  return cms1500Response(body)
}

export async function recordPrimaryPaperMailing(db: D1Database, initial: Actor, input: Data) {
  const { who, claim } = await primaryPaperClaim(db, initial, input.id)
  const version = integer(input.version, 'claim_version', 1)
  const reference = text(input.reference, 'mailing_reference', 150), at = now()
  insist(yes(input.attest), 'confirm_the_signed_paper_claim_was_mailed')
  insist(claim.version === version, 'claim_changed_refresh_and_review_before_recording_mailing', 409)
  const preview = "EXISTS(SELECT 1 FROM bm_claim_events WHERE claim_id=? AND kind='primary_paper_previewed' AND json_extract(detail,'$.claimVersion')=?)"
  insist(await one(db, 'SELECT 1 WHERE ' + preview, claim.id, version), 'open_the_current_CMS1500_before_recording_mailing', 409)
  await commit(db, who, [
    payerAuthority(db, who),
    clientGuard(db, who, claim.client_id),
    guard(db, preview, claim.id, version),
    stmt(db, "UPDATE bm_claims SET status='submitted',updated_at=?,version=version+1 WHERE id=? AND version=? AND status='ready'", at, claim.id, version),
    guard(db, 'changes()=1'),
    stmt(db, "UPDATE bm_cob_stages SET state='sent',updated_at=?,version=version+1 WHERE invoice_id=? AND policy_id=? AND claim_id=? AND priority=1 AND state='unsent'", at, claim.invoice_id, claim.policy_id, claim.id),
    guard(db, 'changes()=1'),
    stmt(db, "INSERT INTO bm_claim_events(id,claim_id,kind,detail,created_at) VALUES(?,?,'primary_paper_mailed',?,?)",
      id(), claim.id, JSON.stringify({ reference, claimVersion: version }), at),
    audit(db, who, 'insurance.primary_paper_mailed', claim.client_id, claim.id)
  ])
  return { id: claim.id, status: 'submitted', reference }
}
