import { registerHooks } from 'node:module';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { mock } from 'node:test';
import { verificationPlan } from './verify-app.mjs';
import { shellWords } from './edition-authoring/workflow-scripts.mjs';

const registrations = new Map();
let currentFile;

// Count registrations without running the journey bodies, including cases
// registered by a table such as the four move-in providers.
export function test(name) {
 registrations.get(currentFile).push(name);
}
export default test;
export { mock };

async function checkBudget() {
 const budget = JSON.parse(await readFile('test-budget.json', 'utf8'));
 const plan = await verificationPlan();
 const commands = [...plan.push, ...plan.nightly].flatMap(shard => shard.commands)
  .map(command => shellWords(command).map(word => word.value));
 const runnerCommands = commands.filter(words => words.includes('--test'));
 const testPath = /^tests\/[\w.-]+\.mjs$/;
 const filesIn = words => words.filter(word => testPath.test(word));
 const files = new Set(runnerCommands.flatMap(filesIn));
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

 let count = 0;
 for (const words of commands) {
  const command = words.join(' ');
  const node = words.indexOf('node');
  if (runnerCommands.includes(words)) {
   const selected = filesIn(words);
   if (!selected.length || words.some(word => word.startsWith('tests/') && !testPath.test(word))) {
    throw Error(`Use explicit test files in: ${command}`);
   }
   const pattern = flag => {
    const option = words.find(word => word === flag || word.startsWith(flag + '='));
    return option && new RegExp(option === flag ? words[words.indexOf(option) + 1] : option.slice(flag.length + 1));
   };
   const included = pattern('--test-name-pattern');
   const excluded = pattern('--test-skip-pattern');
   const matches = selected.flatMap(file => registrations.get(file))
    .filter(name => (!included || included.test(name)) && !excluded?.test(name));
   if (!matches.length) throw Error(`No test cases selected by: ${command}`);
   count += matches.length;
  } else if ((node >= 0 && testPath.test(words[node + 1])) || command === 'pnpm run test:runtime') {
   count++;
  } else if (words.some(word => word.startsWith('tests/') || word.startsWith('test:'))) {
   throw Error(`Unrecognized test command: ${command}`);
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
