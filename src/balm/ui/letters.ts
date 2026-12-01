import { letterRecipient } from '../referrals'
import { check, form, h, hidden, panel, select, stamp, textarea } from './shared'

function letterEntry(s: any, path: string, letter: any, currentRecipient: string | undefined) {
  const snapshot = JSON.parse(letter.snapshot)
  const discharge = snapshot.kind === 'discharge'
  const title = discharge ? 'Discharge summary' : 'Progress letter'
  const stale = discharge && !letter.document_id && currentRecipient !== snapshot.recipient
  if (stale) return `<article class="entry"><h3>${title}</h3><p>The source episode or referring provider changed. Prepare a new discharge summary.</p></article>`
  const fields = hidden('id', letter.id) + hidden('sha256', letter.sha256)
  const download = letter.document_id
    ? `<a href="/api/balm/chart-documents/${h(letter.document_id)}">Download delivered original</a>`
    : `<a href="/api/balm/letters/${h(letter.id)}.pdf">${discharge ? 'Download PDF to review and print' : 'Review exact PDF'}</a>`
  const status = letter.channel === 'print'
    ? `Print handoff recorded ${stamp(s, letter.delivered_at)} by ${h(letter.delivered_by)}`
    : letter.delivered_at ? 'Delivered to patient portal ' + stamp(s, letter.delivered_at) : 'Draft'
  const edit = `<details><summary>Review and edit letter</summary>${form('letter.edit', path,
    fields + textarea('body', 'Letter text', letter.body, 'rows="12" maxlength="20000" required'), 'Save letter draft')}</details>`
  const attestation = discharge
    ? `I reviewed this exact PDF and handed a printed copy to ${snapshot.recipient}.`
    : 'I reviewed this exact PDF and approve delivering it to this patient’s portal. Its original will be fixed.'
  const deliver = form(discharge ? 'letter.handoff' : 'letter.deliver', path,
    fields + check('attest', attestation),
    discharge ? 'Record print handoff' : 'Deliver to patient portal')
  return `<article class="entry"><h3>${title}</h3><p>${h(snapshot.author)} · ${h(snapshot.episode)}</p>${discharge ? `<p>Referring provider: ${h(snapshot.recipient)}</p>` : ''}<p>${status}</p><p>${download}</p>${letter.document_id ? '' : edit + deliver}</article>`
}

/** Uses the patient file's existing forms and disclosure layout. */
export function lettersPanel(s: any, f: any) {
  if (!f.letters) return ''
  const path='/app/clients/'+f.client.id
  const notes=(f.notes??[]).filter((n:any)=>n.status==='signed' && n.authorId===s.actor.staffId)
  const recipients = new Map<string, string>((f.referrals ?? []).map((referral: any) => [referral.episode_id, letterRecipient(referral)]))
  const episodes = new Map<string, string>(notes.map((n: any) => [n.id, n.episodeId]))
  const list = f.letters.map((letter: any) => {
    const recipient = episodes.get(letter.note_id) === letter.episode_id ? recipients.get(letter.episode_id) : undefined
    return letterEntry(s, path, letter, recipient)
  }).join('')
  const choices = (list: any[]) => list.map(n => [n.id, n.createdAt + ' · ' + n.title] as [string, string])
  const prepare=notes.length?`<details><summary>Prepare progress letter</summary>${form('letter.prepare',path,select('noteId','Signed source note',choices(notes)),'Prepare chart-filled draft')}</details>`:'<p>Sign your treatment note before preparing a progress letter.</p>'
  const discharge = notes.filter((n: any) => n.templateDefinition?.kind === 'discharge')
  const referred = discharge.filter((n: any) => recipients.get(n.episodeId))
  const print = referred.length
    ? `<details><summary>Prepare discharge summary</summary>${form('letter.prepare', path, hidden('kind', 'discharge') + select('noteId', 'Signed discharge note', choices(referred)), 'Prepare discharge draft')}</details>`
    : discharge.length ? '<p>A referring provider must be recorded on the discharge episode to prepare a summary for print.</p>' : ''
  return panel('Clinical letters',list+prepare+print,'full','clinical-letters')
}
