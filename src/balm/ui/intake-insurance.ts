import { field, h, select } from './shared'
import { publicText } from './public-language'

type Translate = ReturnType<typeof publicText>
const sexes = (t: Translate): [string, string][] => [['U', t('Unknown', 'Desconocido')], ['F', t('Female', 'Femenino')], ['M', t('Male', 'Masculino')]]
const file = (t: Translate, name: string, label: string, required = false) => `<label>${h(label)} ${t('(JPEG, PNG or WebP; up to 1.9 MB)', '(JPEG, PNG o WebP, hasta 1,9 MB)')}<input type="file" name="${name}" accept="image/jpeg,image/png,image/webp"${required ? ' data-insurance-required' : ''}></label>`

function policy(t: Translate, prefix: string, title: string, none: string, payers: any[]) {
  const required = 'data-insurance-required'
  return `<fieldset data-intake-policy="${prefix}" class="intake-policy"><legend>${title}</legend>`
    + select(prefix + 'PayerId', t('Payer', 'Aseguradora'), [['', none], ...payers.map((p: any): [string, string] => [p.id, p.name])], '', '')
    + `<div data-policy-fields>${field(prefix + 'MemberId', t('Member ID', 'Número de afiliación'), '', 'text', required + ' maxlength="80"')}${field(prefix + 'Group', t('Group number (if listed)', 'Número de grupo (si aparece)'), '', 'text', 'maxlength="50"')}`
    + select(prefix + 'Relationship', t('Patient’s relationship to subscriber', 'Relación del paciente con el titular'), [['self', t('Self', 'Es el titular')], ['spouse', t('Spouse', 'Cónyuge')], ['child', t('Child', 'Hijo o hija')]], 'self', '')
    + `<details data-subscriber><summary>${t('Subscriber details when someone else holds the policy', 'Datos del titular si la póliza está a nombre de otra persona')}</summary>`
    + field(prefix + 'SubscriberFirst', t('Subscriber first name', 'Nombre del titular'), '', 'text', 'data-subscriber-required maxlength="35"')
    + field(prefix + 'SubscriberLast', t('Subscriber last name', 'Apellido del titular'), '', 'text', 'data-subscriber-required maxlength="60"')
    + field(prefix + 'SubscriberDob', t('Subscriber date of birth', 'Fecha de nacimiento del titular'), '', 'date', 'data-subscriber-required')
    + select(prefix + 'SubscriberSex', t('Subscriber sex for payer', 'Sexo del titular ante la aseguradora'), sexes(t), 'U', '') + '</details>'
    + field(prefix + 'StartsOn', t('Coverage starts', 'Inicio de la cobertura'), '', 'date', required)
    + field(prefix + 'EndsOn', t('Coverage ends (if known)', 'Fin de la cobertura (si lo sabe)'), '', 'date', '')
    + file(t, prefix + 'Front', t('Card front', 'Frente de la tarjeta'), true)
    + file(t, prefix + 'Back', t('Card back', 'Reverso de la tarjeta'), true) + '</div></fieldset>'
}

export function insuranceCapture(data: any) {
  const info = data.insurance, t = publicText(data.language)
  return `<fieldset><legend>${t('Insurance and photo ID', 'Seguro y documento de identidad con foto')}</legend><p>${t(
    'If you use insurance, select the payer your clinic has configured, add both sides of each card and your photo ID (a parent’s or guardian’s ID for a child). The clinic verifies your details. Balm creates an eligibility request; this does not confirm coverage.',
    'Si usa seguro, elija una aseguradora de la lista de la clínica. Adjunte ambos lados de cada tarjeta y un documento de identidad con foto. Si el paciente es menor de edad, adjunte el del padre, la madre o el tutor legal. La clínica verifica sus datos. Balm prepara una solicitud de verificación de elegibilidad. La cobertura queda pendiente de confirmación.'
  )}</p>`
    + (info?.payers?.length ? '<div class="intake-policies">'
      + policy(t, 'insurance', t('Primary insurance', 'Seguro principal'), t('No primary insurance', 'Sin seguro principal'), info.payers)
      + policy(t, 'secondary', t('Secondary insurance', 'Seguro secundario'), t('No secondary insurance', 'Sin seguro secundario'), info.payers)
      + '</div><div data-insurance-shared>'
      + select('insurancePatientSex', t('Patient sex for payer', 'Sexo del paciente ante la aseguradora'), sexes(t), 'U', '')
      + field('insuranceAddress', t('Patient street address', 'Calle y número del domicilio del paciente'), '', 'text', 'data-insurance-required maxlength="100" autocomplete="street-address"')
      + field('insuranceCity', t('City', 'Ciudad'), '', 'text', 'data-insurance-required maxlength="30" autocomplete="address-level2"')
      + field('insuranceState', t('State', 'Estado'), '', 'text', 'data-insurance-required maxlength="2" autocomplete="address-level1"')
      + field('insurancePostalCode', t('ZIP code', 'Código postal'), '', 'text', 'data-insurance-required maxlength="10" autocomplete="postal-code"') + '</div>'
      : `<p>${t('The clinic has not configured insurance intake yet. Contact the clinic to provide your coverage details.', 'La clínica aún no recopila los datos del seguro en línea. Comuníquese con la clínica para proporcionar los datos de su cobertura.')}</p>`)
    + file(t, 'identityPhoto', t('Photo ID', 'Documento de identidad con foto')) + '</fieldset>'
}

export const insuranceCaptureScript = `(()=>{
  const policies=[...document.querySelectorAll('[data-intake-policy]')];
  if(!policies.length)return;
  const form=policies[0].closest('form');
  const update=()=>{
    form.elements.secondaryPayerId.disabled=!form.elements.insurancePayerId.value;
    let any=false;
    for(const box of policies){
      const prefix=box.dataset.intakePolicy,payer=form.elements[prefix+'PayerId'];
      const active=!payer.disabled&&!!payer.value,dependent=form.elements[prefix+'Relationship'].value!=='self';
      any=any||active;
      for(const input of box.querySelectorAll('[data-policy-fields] input,[data-policy-fields] select')){
        input.disabled=!active||!!input.closest('[data-subscriber]')&&!dependent;
        input.required=!input.disabled&&(input.hasAttribute('data-insurance-required')||input.hasAttribute('data-subscriber-required'));
      }
      box.querySelector('[data-subscriber]').open=active&&dependent;
    }
    for(const input of form.querySelectorAll('[data-insurance-shared] input,[data-insurance-shared] select')){
      input.disabled=!any;
      input.required=any&&input.hasAttribute('data-insurance-required');
    }
    const identity=form.elements.identityPhoto;
    identity.required=any;
    // Removing the payer makes ID optional again, including after Spanish native validation.
    if(!any)identity.setCustomValidity('');
  };
  form.addEventListener('change',update);
  update();
})();`
