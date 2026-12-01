import type { PatientLanguage } from '../patient-language'
import { publicText } from './public-language'
import { policyField, policyKinds, optionalPolicy } from '../intake/policies'
import { field, form, h, hidden, panel, select } from './shared'

export function policyForms(s: any) {
  return panel('Consent and policy documents', '<p>Publish your clinic’s documents here. Each publication is permanent; changes create a new version. Patients review each document and sign the versions they accept. Telehealth and SMS consent can be declined.</p>'
    + policyKinds.map(([kind, label]) => {
      const p = (s.policies ?? []).find((p: any) => p.kind === kind)
      return `<details class="entry"><summary>${h(label)} · ${p ? `version ${p.version}` : 'Not published'}</summary>`
        + form('consent.publish', '/app/intake', hidden('kind', kind) + hidden('version', p?.version ?? 0)
          + field('title', 'Document title', p?.title ?? label, 'text', 'required maxlength="160"')
          + `<label>Full document text<textarea name="body" required maxlength="30000" rows="10">${h(p?.body ?? '')}</textarea></label>`, p ? 'Publish updated policy' : 'Publish policy') + '</details>'
    }).join(''), 'full')
}
export function patientPolicies(policies: any[], language: PatientLanguage = 'en') {
  if (!policies.length) return ''
  const t = publicText(language)
  return `<fieldset><legend>${t('Documents to review and sign', 'Documentos para revisar y firmar')}</legend><p>${t(
    'Read each document. Your signature below signs each document you accept. SMS and telehealth consent are optional.',
    'Lea cada documento. Su firma al final se aplica a cada documento que acepte. El consentimiento para mensajes de texto y telesalud es opcional.'
  )}</p>` + policies.map(p => {
    const translated = language === 'es' && p.id === 'treatment-records-2026-10-17-v1'
    const title = translated ? 'Consentimiento para el tratamiento' : p.title
    const original = `<div style="white-space:pre-wrap"${translated ? ' lang="en"' : ''}>${h(p.body)}</div>`
    const body = translated
      ? '<p>Doy mi consentimiento para que la clínica me preste los servicios de terapia que se han comentado conmigo. Reconozco que la clínica guarda mis respuestas del formulario de admisión y mi expediente de tratamiento para brindarme atención. He tenido la oportunidad de hacer preguntas. Al firmar a continuación, confirmo que deseo firmar este reconocimiento.</p><details><summary>Texto original en inglés que se conserva en el PDF</summary>' + original + '</details>'
      : original
    return `<article class="entry"><h3>${h(title)} · ${t('version', 'versión')} ${p.version}</h3>${body}${hidden(policyField(p.kind, 'Version'), p.id)}`
      + (optionalPolicy(p.kind) ? select(policyField(p.kind, 'Accepted'), t(`${title} decision`, `Su decisión sobre ${title}`), [
        ['', t('Choose your decision', 'Seleccione una opción')], ['on', t('I accept and sign this document', 'Acepto y firmo este documento')], ['decline', t('I decline', 'No acepto')],
      ], '')
        : `<label class="check"><input type="checkbox" name="${policyField(p.kind, 'Accepted')}" value="on" required><span>${t(`I have read and intend to sign ${h(title)}.`, `He leído y deseo firmar el documento «${h(title)}».`)}</span></label>`) + '</article>'
  }).join('') + '</fieldset>'
}
