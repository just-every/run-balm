import type { PatientLanguage } from '../patient-language'
import { h } from './shared'

export const publicText = (language: PatientLanguage = 'en') =>
  (english: string, spanish: string) => language === 'es' ? spanish : english

export function publicLanguageLinks(path: string, params: Record<string, string>, current: PatientLanguage) {
  const href = (lang: PatientLanguage) => h(path + '?' + new URLSearchParams({ ...params, lang }))
  return `<nav aria-label="Language / Idioma"><a href="${href('en')}" lang="en"${current === 'en' ? ' aria-current="true"' : ''}>English</a> · <a href="${href('es')}" lang="es"${current === 'es' ? ' aria-current="true"' : ''}>Español</a></nav>`
}

// Keep native validation and focus behavior while supplying Spanish messages even in an English browser.
export const spanishValidationScript = `(()=>{
  const main=document.querySelector('main.public');
  main.querySelector('.notice.error')?.focus();
  main.addEventListener('invalid',event=>{
    const input=event.target, validity=input.validity;
    if(validity.customError)return;
    let message='Revise el valor de este campo.';
    if(validity.valueMissing)message='Complete este campo.';
    else if(validity.typeMismatch && input.type==='email')message='Escriba un correo electrónico válido.';
    else if(validity.rangeUnderflow || validity.rangeOverflow)message='Escriba un valor entre '+input.min+' y '+input.max+'.';
    else if(validity.stepMismatch && input.type==='number')message='Escriba un número entero.';
    else if(validity.tooLong)message='Escriba como máximo '+input.maxLength+' caracteres.';
    input.setCustomValidity(message);
  },true);
  const clear=event=>event.target.setCustomValidity?.('');
  main.addEventListener('input',clear);
  main.addEventListener('change',clear);
})();`
