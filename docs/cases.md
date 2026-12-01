The case agent follows each referral from authorization to paid claim. Open **Cases** (owner, reception and biller) to see every case in one list, where each one stands, and the next step Balm has lined up for a person to approve.

## Open a case

A case starts from a referral. In **Cases**, open **New referral** and choose the patient, the insurance policy the case bills (or self-pay), the date the referral arrived, the referring provider and their NPI, the diagnosis and what was ordered. For an insured case, start its episode of care so the progress note and plan of care can be filed to the case.

If you’re the clinic owner, you can attach a fax PDF you already received (up to 1 MB). Confirm it matches the patient and referral before opening the case. Download the original from the case or find it under **Chart history** in the patient’s file. The fax follows the referral’s episode of care, even if you start the episode later. Treating clinicians can read it in chart history.

The case covers visits filed to its episode. Older referrals without an episode cover unfiled visits from the referral date until the next referral.

## Where each case stands

Each case shows nine stages, each worked out from the clinic’s own records and linked to the record it rests on:

- **Referral**: who referred the patient and when.
- **Intake**: whether the patient’s intake form has come back.
- **Eligibility**: the latest 271 response; stale after 30 days, stalled when coverage is inactive or changed.
- **Authorization**: visits used, booked and left on the current authorization, and when it ends; waiting at 2 visits left or 14 days to expiry, stalled when none are left or it has expired.
- **Visits**: attended visits and the next one booked.
- **Notes signed**: stalled while an attended visit has no signed note.
- **Claim sent**, **ERA posted** and **Paid or denied**: claims made from signed visits, remittances posted, denials with their payer codes, and the patient’s balance.

A stage that waits on the clinic says what moves it and links to where: record an eligibility check made by phone or upload the payer’s 271, fix each reason a held claim names, download a claim file for upload, or upload the payer’s 835.

## What moves a case to paid or denied

A claim leaves Balm as an 837P claim file you upload to your clearinghouse or the payer’s portal (or through the clearinghouse connection, when one is set up). The payer answers with an 835, which the clearinghouse or the portal gives you. Upload it at the bottom of **Cases** or on the **Insurance** page: posting it marks each claim paid or denied, records the patient’s share and moves the case to **Paid or denied**. A 277CA only says the claim was received or rejected. Without a clearinghouse, check eligibility by phone or the payer’s website and record it in the patient file; see [Insurance billing](/docs/insurance).

The top line of each case is the first stage that stalled, or else the furthest stage still waiting. A case reads **Reconciled** once every claim is paid and the patient owes nothing.

## Next steps, approved by a person

The agent lines up these steps when the records call for them, each with the records it used:

- **Re-verify eligibility** when coverage was never checked, is older than 30 days, or the last response was not active. Approving prepares the 270 inquiry for the next visit (and sends it through the clearinghouse adapter when one is set up).
- **Request more authorized visits** when 2 or fewer are left, the authorization ends within 14 days, or a claim was denied for a missing authorization (CARC 197). Use **Reauthorization** for cases with an episode of care. For older referrals without episode filing, the owner can approve an email to the case’s authorization contact with its supporting signed note attached.
- **Send the claim** for an attended visit with a signed note and an approved invoice. Approving prepares and scrubs the claim and puts it in its own 837P batch (sent through the adapter when one is set up).
- **Fix and resubmit a denial**, with the payer’s reason and what to do. A missing-authorization denial waits until the payer’s authorization is recorded. Approving prepares the corrected claim and batches it.
- **Send a patient statement** once the payer has paid and the patient owes a balance, at most every 14 days. Approving emails the patient a private link to their statement.

Nothing is sent until a person at the desk ticks **I reviewed this step and the records it cites** and approves. Balm keeps every approval with who approved it, when, the records cited and the exact wording sent. If the records change after the page was opened, the approval is refused and the step is shown again. An agent key cannot approve.

## Review a payment plan draft

For an eligible posted patient balance, **Cases** proposes two monthly installments and links to the patient’s ledger. Select **Open payment plan draft** to review the amounts in the patient file. The existing form opens with the proposed installment terms filled in when Stripe is connected and the patient has a saved card.

Agree the proposed amounts and first charge date with the patient, then record their explicit authorization and where it is kept. Each charge stays within the authorized amount and the remaining balance. To agree to different amounts, open the ordinary payment-plan form in the patient file. Opening a draft creates no plan, charge or message. If a payment posts or the balance changes, return to **Cases** for a fresh proposal.

## Record a reauthorization

In **Cases**, open **Reauthorization** for the insured referral. The owner or biller can prepare a fixed PDF from a signed progress note with recorded outcome scores and the plan of care signed by the same therapist in that episode.

The owner opens **Review exact reauthorization packet PDF** and approves its release. The biller downloads the approved copy within seven days, submits it in Availity or the payer’s portal, and records the date and submission reference on the case. When the payer responds, record the decision and its source in the same case. An approval creates one authorization with the dates, allowance and booking rules you recorded. A denial is kept in the case history.

## Wording with your AI key

The rules above are plain code: the agent lists cases and next steps with no AI key. The owner’s AI key from **Clinic → Scribe** is used only to word the request paragraph of an authorization letter, from the case’s facts and signed note without the patient’s name, birth date or member ID. Without a key the page says so and Balm uses its standard paragraph. Every paragraph can be edited before it is approved. On RER Managed hosting, which has no outbound connection to AI providers yet, drafted wording is not available.


## Prepare a denial appeal

After importing a denial and recording the covering payer authorization, open the case and select **Prepare denial appeal**. Balm freezes the letter, claim and original adjudication references, authorization record and signed-note release. In the patient file the owner reviews and approves the exact note-release digest. The biller then downloads **appeal evidence** and approves the exact appeal preparation. The release lasts seven days; expiry or owner revocation prevents approval, even after an earlier download.

Approval records the biller and sends nothing. Staff perform external submission through the payer or clearinghouse. The case continues to show **awaiting payment** until a later payer payment posts. Reimporting the same remittance cannot pay twice. Export and restore retain the immutable packet, original adjudications and revoked access. The biller's case view includes billing facts and released evidence, without unrelated clinical letter drafts.
