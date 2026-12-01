// Clinic records, the access audit, import originals and their journals travel
// together. Credentials do not: agent keys, patients' pay links (the desk sends new
// ones) and the sealed Stripe connection (a restored install connects its key again), the scribe's sealed model key, and the backup storage
// record with its sealed credentials and run history (a restored clinic sets its own backups up again). Settings and the default intake form are
// migration-seeded rows, which a restore replaces.
export default {
  product: 'clinic/balm',
  exportRow(table, row) {
    if (table === 'bm_continuity_offers') return { ...row, execution_authority: 0, session_id: null }
    if (table === 'bm_continuity_proposals') return { ...row, review_authority: 0 }
    if (table === 'bm_inbox_preparations') return { ...row, authority: 0 }
    if (table === 'bm_offer_recipients') return { ...row, offer_authority: 0, offer_token_hash: 'archived:' + JSON.stringify([row.offer_id, row.entry_id]) }
    return row
  },
  importSafety: { bm_continuity_offers: { execution_authority: [0] }, bm_continuity_proposals: { review_authority: [0] }, bm_inbox_preparations: { authority: [0] }, bm_offer_recipients: { offer_authority: [0] } },
  importRow(table, row) {
    if (table === 'bm_continuity_offers') return { ...row, execution_authority: 0, session_id: null }
    if (table === 'bm_continuity_proposals') return { ...row, review_authority: 0 }
    if (table === 'bm_inbox_preparations') return { ...row, authority: 0 }
    return table === 'bm_offer_recipients' ? { ...row, offer_authority: 0 } : row
  },
  async validateStaged({ db, tables, manifest }) {
    // Restore suspends triggers. Check the same patient and original-entry rules before publishing rows.
    const disclosures = manifest.tables.find(table => table.name === 'bm_disclosures')
    if (!disclosures?.columns.some(column => column.name === 'corrects_id')) return true
    const staged = '"' + tables.bm_disclosures.replaceAll('"', '""') + '"'
    const invalid = await db.prepare(`SELECT 1 FROM ${staged} correction
      LEFT JOIN ${staged} original ON original.id=correction.corrects_id
        AND original.client_id=correction.client_id AND original.corrects_id IS NULL
      WHERE correction.corrects_id IS NOT NULL AND original.id IS NULL LIMIT 1`).first()
    return !invalid
  },
  includeTables: ['agent_door_audit', 'rer_mail_event_receipts', 'rer_mail_event_states', 'oa_operators', 'oa_bootstrap', 'oa_invitation_cancellations'],
  secretColumns: {bm_booking_payments:['checkout_url']},
  excludeTables: ['agent_door_state','agent_door_agents','agent_door_calls','agent_door_approvals','agent_door_reviews','agent_door_events','agent_door_usage','bs_settings','bs_team','bs_audit','bs_logo','bs_overrides','bs_assert','bm_continuity_revision','bm_hosting_qualifications','bm_patient_mode','bm_retail_staff_grants','bm_booking_payment_tokens','bm_accounting_connection','bm_portal_sms_codes','bm_guardian_links','bm_guardian_sessions','bm_integration_hooks','bm_schedule_revision','bm_staff_factors','bm_staff_factor_pending','bm_staff_recovery','bm_staff_session_proofs','bm_staff_factor_attempts','bm_mail_reply_links', 'bm_calendar_feeds', 'bm_agent_keys', 'bm_pay_links', 'bm_stripe', 'bm_scribe', 'bm_backup_settings', 'bm_backup_runs', 'bm_message_links', 'bm_visit_reply_links', 'bm_portal_links', 'bm_portal_sessions', 'bm_portal_rates', 'bm_consent_links'],
  replaceableTables: ['bm_staff_security_policy','bm_settings', 'bm_intake_forms', 'bm_consent_policies', 'bm_medicare_settings', 'bm_documentation_settings'],
  requiredConfiguration: ['OWNER_EMAIL', 'SESSION_SECRET', 'SETUP_TOKEN', 'AUTH_ORIGIN', 'MAIL_PROVIDER', 'MAIL_FROM'],
}
