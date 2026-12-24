import { createMailSender } from './modules/mail/index.mjs'
import { parseAddress } from './modules/mail/src/core/validation.mjs'

const silentMail = env => env.RER_DEMO === '1' || env.AUTH_LOCAL === 'true'

/** Run Edit Run's mail relay delivers to the installation's owner only. */
export function ownerOnlyMail(env) {
 return env.MAIL_PROVIDER === 'rer' && !silentMail(env)
}

// The address the relay mails. An unreadable owner address admits no one.
function relayOwnerEmail(env) {
 try { return parseAddress(env.OWNER_EMAIL).email.toLowerCase() } catch { return null }
}

/** On the relay a staff address is answered like an unknown one: no link, no send, so the answer does not show who works here. */
export function operatorMailHooks(env) {
 if (!ownerOnlyMail(env)) return {}
 const reaches = ({ email }) => email === relayOwnerEmail(env)
 return { beforeMagicLink: reaches, mailReaches: reaches }
}

/** Whether sign-in mail reaches staff. Where it does not, the owner hands them their invitation link. */
export function teamMail(env) {
 return env.MAIL_PROVIDER !== 'none' && Boolean(operatorMail(env) && env.MAIL_FROM) && !silentMail(env) && !ownerOnlyMail(env)
}

export function operatorMail(env) {
 if (env.MAIL_PROVIDER === 'none') return {
  async send() { return { status: 'rejected', provider: 'none', providerMessageId: null, code: 'mail_off' } },
 }
 // Development and demo sends succeed silently without storing messages.
 if (env.RER_DEMO === '1' || env.AUTH_LOCAL === 'true') return createMailSender({ provider: 'development', mode: 'development' })
 if (!env.MAIL_PROVIDER || env.MAIL_PROVIDER === 'development') return undefined
 return {
  async send(message) {
   return createMailSender({ provider: env.MAIL_PROVIDER, mode: 'production', apiKey: env.MAIL_API_KEY, ...(env.MAIL_PROVIDER === 'rer' ? { relayUrl: env.MAIL_RELAY_URL } : {}), ...(env.MAIL_PROVIDER === 'cloudflare' ? { accountId: env.MAIL_ACCOUNT_ID } : {}) }).send(message)
  },
 }
}
