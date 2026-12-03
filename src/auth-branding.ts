import branding from './branding.json'
import { installationName } from './installation-name'
import { h } from './balm/ui/shared'
import type { MailSender, OperatorAuth } from './modules/operator-auth/index.mjs'

// Setup accepts company names up to 120 characters. Base auth's configuration
// accepts up to 80, so longer names are applied at the presentation boundary.
export const authName = installationName.length <= 80 ? installationName : branding.name

export function withInstallationPresentation(auth: OperatorAuth): OperatorAuth {
  if (authName === installationName) return auth
  return { ...auth, presentation: { ...auth.presentation, productName: installationName } }
}

export function withInstallationMail(sender: MailSender | undefined): MailSender | undefined {
  if (!sender || authName === installationName) return sender

  // Rewrite the rendered copy without touching the link, sender or recipient.
  const escapedAuthName = h(authName)
  const escapedInstallationName = h(installationName)
  return {
    async send(message) {
      if (!message.html || !message.subject.endsWith(' ' + authName)) return sender.send(message)
      const paragraphEnd = message.text.indexOf('\n\n')
      const intro = message.text.slice(0, paragraphEnd)
        .replace(` ${authName}. `, () => ` ${installationName}. `)
      const text = intro + message.text.slice(paragraphEnd)
      const html = message.html.replace(/>([^<>]+)</g, (_, copy: string) => {
        const branded = copy.endsWith(' ' + escapedAuthName)
          ? copy.slice(0, -escapedAuthName.length) + escapedInstallationName
          : copy.replace(` ${escapedAuthName}. `, () => ` ${escapedInstallationName}. `)
        return `>${branded}<`
      })
      const subject = message.subject.slice(0, -authName.length) + installationName
      return sender.send({ ...message, subject, text, html })
    },
  }
}
