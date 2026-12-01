import { registerHooks } from 'node:module';
import { readFile, readdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { mock } from 'node:test';
import { verificationPlan } from './verify-app.mjs';
import { shellWords } from './edition-authoring/workflow-scripts.mjs';

const registrations = new Map();
const testPath = /^tests\/[\w.-]+\.mjs$/;
const supportingChecks = new Set([
 'pnpm run typecheck',
 'pnpm run build',
 'pnpm run check --profile first-party',
 'node scripts/check-test-budget.mjs',
 'node scripts/contract-docs.mjs check REPORT-003',
 'node scripts/contract-docs.mjs check',
]);
let currentFile;

// Count registrations without running the journey bodies, including cases
// registered by a table such as the four move-in providers.
export function test(name, options) {
 if (typeof name !== 'string' || options?.skip || options?.todo || options?.only) {
  throw Error(`Expected an active named test in ${currentFile}`);
 }
 registrations.get(currentFile).push({ name, executions: 0 });
}
export default test;
export { mock };

function classify(command) {
 const words = shellWords(command).map(word => word.value);
 if (words[0]?.startsWith('BALM_UI_SCREENSHOTS=')) words.shift();
 const invocation = words.join(' ');
 if (supportingChecks.has(invocation)) return { executions: 0 };
 if (invocation === 'pnpm run test:runtime' ||
  (words[0] === 'node' && testPath.test(words[1]) &&
   (words.length === 2 || invocation === 'node tests/runtime.mjs --owned-clean-start'))) {
  return { executions: 1 };
 }
 if (words[0] !== 'node' || words[1] !== '--test') throw Error(`Unrecognized verification command: ${command}`);

 const files = [], patterns = new Map();
 for (const word of words.slice(2)) {
  const pattern = /^--test-(name|skip)-pattern=(.+)$/s.exec(word);
  if (pattern && !patterns.has(pattern[1])) patterns.set(pattern[1], new RegExp(pattern[2]));
  else if (testPath.test(word)) files.push(word);
  else if (word !== '--test-concurrency=1') throw Error(`Unsupported Node test argument: ${word}`);
 }
 if (!files.length) throw Error(`Use explicit test files in: ${command}`);
 return { command, files, included: patterns.get('name'), excluded: patterns.get('skip') };
}

async function checkBudget() {
 const budget = JSON.parse(await readFile('test-budget.json', 'utf8'));
 const plan = await verificationPlan();
 const commands = [...plan.push, ...plan.nightly].flatMap(shard => shard.commands).map(classify);
 const runnerCommands = commands.filter(entry => entry.files);
 const testFiles = (await readdir('tests')).filter(file => file.endsWith('.test.mjs'));
 const files = new Set([...testFiles.map(file => `tests/${file}`), ...runnerCommands.flatMap(entry => entry.files)]);
 const testModules = new Set([...files].map(file => pathToFileURL(file).href));
 const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
   if ((specifier === 'node:test' || specifier === 'test') && testModules.has(context.parentURL)) {
    return { url: import.meta.url, shortCircuit: true };
   }
   return nextResolve(specifier, context);
  },
 });
 try {
  for (const file of files) {
   currentFile = file;
   registrations.set(file, []);
   await import(pathToFileURL(file).href);
   if (!registrations.get(file).length) throw Error(`No tests registered in ${file}`);
  }
 } finally {
  hooks.deregister();
 }

 let count = commands.reduce((total, entry) => total + (entry.executions ?? 0), 0);
 for (const { command, files, included, excluded } of runnerCommands) {
  const matches = files.flatMap(file => registrations.get(file))
   .filter(({ name }) => (!included || included.test(name)) && !excluded?.test(name));
  if (!matches.length) throw Error(`No test cases selected by: ${command}`);
  for (const entry of matches) entry.executions++;
  count += matches.length;
 }
 for (const [file, cases] of registrations) {
  for (const { name, executions } of cases.filter(entry => entry.executions !== 1)) {
   console.error(`${file}: expected one execution, found ${executions} for ${name}`);
   process.exitCode = 1;
  }
 }
 console.log(`Balm verification: ${count} tests (cap ${budget.cap})`);
 if (count > budget.cap || count !== budget.count) {
  console.error('The measured count must match test-budget.json and stay within its cap.');
  process.exitCode = 1;
 }
}

if (process.argv[1] === import.meta.filename) {
 checkBudget().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
 });
}
