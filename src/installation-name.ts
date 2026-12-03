import branding from './branding.json'

const { businessName, name }: { businessName?: string; name: string } = branding
export const installationName = businessName?.trim() || name
