import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { operatorInstaller, developmentTarget, previewTarget } from '@runeditrun/rer/operator-installer';
import { selectLocalState } from '@runeditrun/rer/local/state';
import { commandAdapter as createCommandAdapter } from '@runeditrun/rer/adapter';
import { ownerDeploy } from '@runeditrun/rer/deploy';
import { localPortability } from '@runeditrun/rer/portability';
import * as model from './ui/seed.mjs';

// Local lifecycle commands need no Wrangler registry lookup or telemetry.
// Hiding its banner also disables the banner's automatic npm version request.
process.env.WRANGLER_HIDE_BANNER = 'true';
process.env.WRANGLER_SEND_METRICS = 'false';
process.env.WRANGLER_SEND_ERROR_REPORTS = 'false';
// Local Request.cf uses Miniflare's built-in placeholder, never a remote IP lookup.
process.env.CLOUDFLARE_CF_FETCH_ENABLED = 'false';

export { selectLocalState };
const lifecycle = operatorInstaller({
 database: 'foundation', features: model.features,
 async prepare({ root, input, store }) {
  // export and import run prepare without answers; the saved branding stays.
  if (input.APP_NAME === undefined && input.PRIMARY_COLOR === undefined) return;
  // rer retains arbitrary offer and person properties that other seeds may use.
  // Keep only Balm's inputs in the source that setup commits and bundles.
  const firstRunPath = join(root, 'src/first-run.json');
  const firstRun = JSON.parse(await readFile(firstRunPath, 'utf8'));
  if (firstRun.content) {
   const { offers, people } = firstRun.content;
   if (offers) firstRun.content.offers = offers.map(({ name, minutes, price, discipline }) => {
    if (discipline != null && typeof discipline !== 'string') throw Error('Company offer discipline must be pt, ot or slp.');
    return { name, minutes, price, discipline };
   });
   if (people) firstRun.content.people = people.map(({ name, email, role, hours }) =>
    ({ name, email, role: typeof role === 'string' ? role : undefined, hours }));
   await writeFile(firstRunPath, JSON.stringify(firstRun, null, 2) + '\n');
  }
  await store.step('Saving application branding');
  // The clinic's name and time zone ride with the name into the build; src/balm/setup-clinic.ts applies them once.
  const file = join(root, 'src/branding.json'), saved = JSON.parse(await readFile(file, 'utf8'));
  await writeFile(file, JSON.stringify({ ...saved, name: input.APP_NAME, primaryColor: input.PRIMARY_COLOR, businessName: input.BUSINESS_NAME ?? saved.businessName ?? '', timeZone: input.WORKSPACE_TIMEZONE ?? saved.timeZone ?? '' }, null, 2) + '\n');
 },
});
export const adapter = lifecycle;
export const { install } = lifecycle;
export const commandAdapter = createCommandAdapter(lifecycle, {
 dev: developmentTarget, preview: previewTarget, verify: ['pnpm', ['run', 'verify:app']], deploy: ownerDeploy('deploy.json', lifecycle),
 mailOffSignIn: 'rer signin',
 portability: localPortability({ database: 'foundation', policyModule: 'src/balm/archive-policy.mjs', transient: ['local runtime caches and logs'] }),
 setup: { manifestFile: 'rer-setup.json' }, browserModule: 'scripts/installer/ui/seed.mjs',
 // The run site (rer build --site, rer deploy --site, RER_SITE): pages from
 // edition identity and Run data, written to an ignored folder; its domain is in deploy-site.json.
 site: { entry: 'src/site/pages.tsx', output: 'dist/site', declaration: 'deploy-site.json', config: 'vite.site.config.ts' },
 // Local dev identity: the local-only Worker entry, the build output rer build
 // scans for the dev layer.
 devIdentity: { entry: 'src/server.dev.ts', output: ['dist'] },
 localOnlyKeys: ['RER_DEV_ORIGIN', 'RER_DEV_IDENTITY'],
 product: model.product.name, input: { names: { email: 'OWNER_EMAIL', name: 'displayName' }, async defaults(root) { const { readFile } = await import('node:fs/promises'); const branding = JSON.parse(await readFile(join(root, 'src/branding.json'), 'utf8')); return { APP_NAME: branding.name, PRIMARY_COLOR: branding.primaryColor, BUSINESS_NAME: branding.businessName ?? '', WORKSPACE_TIMEZONE: branding.timeZone ?? '' }; } },
});
