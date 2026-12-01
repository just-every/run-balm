import { insuranceCapture, insuranceCaptureScript } from './intake-insurance'
import { patientPolicies } from './consents'
import { field, hidden, select } from './shared'
import { publicText } from './public-language'
import type { PatientLanguage } from '../patient-language'
import type { Question } from '../domain/intake'

/** Insert immediately before the intake submit button. The containing form uses multipart/form-data. */
export function intakePatientEnhancement(data: any) {
  return insuranceCapture(data) + patientSignature(data.policies, data.language)
}

// Match the shipped wording as well as the ID. Clinic edits can reuse these IDs.
const builtInQuestions: Record<string, [string, string]> = {
  reason: ['What brings you in?', '¿Cuál es el motivo de su consulta?'],
  history: ['How long has this been going on, and has it happened before?', '¿Desde cuándo le ocurre? ¿Le ha pasado antes?'],
  conditions: ['Medical conditions, injuries or surgeries we should know about', 'Enfermedades, lesiones o cirugías que debamos conocer'],
  medications: ['Current medications', 'Medicamentos que toma actualmente'],
  emergency: ['Emergency contact name and phone', 'Nombre y teléfono del contacto de emergencia'],
  consent: ['I consent to assessment and treatment, and I understand I can ask questions or stop at any time.', 'Doy mi consentimiento para la evaluación y el tratamiento. Entiendo que puedo hacer preguntas o detener el tratamiento en cualquier momento.'],
}

export function patientQuestionLabel(question: Question, language: PatientLanguage) {
  const builtIn = builtInQuestions[question.id]
  return language === 'es' && builtIn?.[0] === question.label ? builtIn[1] : question.label
}

export function patientSignature(policies: any[], language: PatientLanguage = 'en') {
  if (!policies.length) return ''
  const t = publicText(language)
  return `${patientPolicies(policies, language)}<fieldset><legend>${t('Your signature', 'Su firma')}</legend><p>${t(
    'Your signature, signer relationship, time, IP address and each accepted document’s exact version are kept in a fixed PDF on the chart.',
    'El expediente conserva un PDF con su firma, su relación con el paciente, la hora, la dirección IP y la versión exacta de cada documento que acepte.'
  )}</p>
    ${field('signerName', t('Signer’s full name', 'Nombre completo de quien firma'), '', 'text', 'required maxlength="150" autocomplete="name"')}
    ${select('signerRelationship', t('I am signing as', 'Firmo en calidad de'), [['patient', t('Patient', 'Paciente')], ['parent', t('Parent', 'Padre o madre')], ['guardian', t('Guardian', 'Tutor legal')]])}
    <p id="signature-help">${t('Draw with your finger, pen or mouse below, or type your signature in the field underneath.', 'Dibuje con el dedo, un lápiz digital o el ratón. También puede escribir su firma en el campo de abajo.')}</p>
    <canvas id="intake-signature" width="900" height="300" aria-label="${t('Draw your signature', 'Dibuje su firma')}" aria-describedby="signature-help" class="intake-signature"></canvas>
    <button type="button" id="intake-signature-clear" class="secondary">${t('Clear drawing', 'Borrar el dibujo')}</button>
    ${hidden('signature', '')}${field('signatureTyped', t('Or type your signature', 'O escriba su firma'), '', 'text', 'maxlength="150" autocomplete="off"')}
    <p id="intake-signature-error" role="alert"></p></fieldset>`
}

export const intakePatientStyle = `
  .public form>fieldset{display:grid;gap:12px;padding:16px}
  .public fieldset p{margin:0}
  .public form>fieldset .check>input[type=checkbox]{width:24px;height:24px}
  .intake-signature{display:block;width:100%;max-width:600px;height:200px;border:1px solid var(--field);border-radius:10px;touch-action:none;background:var(--rer-surface)}
`

export const intakeSignatureScript = (language: PatientLanguage) => {
  const t = publicText(language)
  return insuranceCaptureScript + `(()=>{
      const canvas=document.getElementById('intake-signature');if(!canvas)return;
      const form=canvas.closest('form'),ctx=canvas.getContext('2d'),saved=form.elements.signature,typed=form.elements.signatureTyped,error=document.getElementById('intake-signature-error');
      let strokes=[],active=null;ctx.strokeStyle='#142232';ctx.lineWidth=3;ctx.lineCap='round';ctx.lineJoin='round';
      const point=e=>{const r=canvas.getBoundingClientRect();return[Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))]};
      canvas.addEventListener('pointerdown',e=>{if(strokes.length>=80)return;e.preventDefault();canvas.setPointerCapture(e.pointerId);active=[point(e)];strokes.push(active);typed.value='';error.textContent=''});
      canvas.addEventListener('pointermove',e=>{if(!active)return;e.preventDefault();if(strokes.reduce((n,s)=>n+s.length,0)>=4000)return;const p=point(e),last=active[active.length-1];if(Math.abs(p[0]-last[0])+Math.abs(p[1]-last[1])<0.002)return;active.push(p);ctx.beginPath();ctx.moveTo(last[0]*canvas.width,last[1]*canvas.height);ctx.lineTo(p[0]*canvas.width,p[1]*canvas.height);ctx.stroke()});
      const finish=()=>{if(active&&active.length<2)strokes.pop();active=null;saved.value=JSON.stringify(strokes)};
      canvas.addEventListener('pointerup',finish);canvas.addEventListener('pointercancel',finish);
      document.getElementById('intake-signature-clear').addEventListener('click',()=>{strokes=[];active=null;saved.value='';ctx.clearRect(0,0,canvas.width,canvas.height)});
      typed.addEventListener('input',()=>{if(typed.value.trim()){strokes=[];saved.value='';ctx.clearRect(0,0,canvas.width,canvas.height)}});
      form.addEventListener('submit',e=>{finish();if(!typed.value.trim()&&strokes.reduce((n,s)=>n+s.length,0)<4){e.preventDefault();error.textContent=${JSON.stringify(t('Draw or type your signature before sending the form.', 'Dibuje o escriba su firma antes de enviar el formulario.'))};typed.focus();return}for(const control of form.querySelectorAll('input[type=file]')){const file=control.files[0];if(file&&file.size>1900000){e.preventDefault();error.textContent=${JSON.stringify(t('Each photo must be 1.9 MB or smaller.', 'Cada foto debe pesar 1,9 MB o menos.'))};control.focus();return}}});
    })();`
}
