/**
 * Clones the Magento a project's profile names, where it names one.
 *
 *   node magento.mjs <project> <profile> <folder>
 *
 * With no profile that names one it says so, and the caller uses a standard one.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { cloned } from './git.mjs';
import { settingsOf } from './project.mjs';

const [project, profile, folder] = process.argv.slice(2);
const output = (name, value) => appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);

const { application, repository, branch } = settingsOf(project, profile);
if (application === 'other' || repository === '') process.exit(0);

rmSync(folder, { recursive: true, force: true });
const { problem } = cloned(repository, branch, folder);
const why = {
  'missing-key': `${repository} could not be read. Where it is private, this repository needs a secret named MAGENTO_REPOSITORY_KEY.`,
  refused: `${repository} could not be read with MAGENTO_REPOSITORY_KEY. Its public half has to be a deploy key there.`,
  'no-branch': `${repository} has no branch ${branch}.`,
}[problem];
const said = why ?? (existsSync(path.join(folder, 'composer.json')) ? null : `${repository} has no composer.json, so it holds no Magento.`);
if (said !== null) {
  console.log(`::error title=No Magento to test with::${said}`);
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### No test was run\n\n${said}\n`);
  process.exit(1);
}

const hash = createHash('sha256');
for (const file of ['composer.json', 'composer.lock']) {
  const at = path.join(folder, file);
  if (existsSync(at)) hash.update(readFileSync(at));
}
output('packages', hash.digest('hex').slice(0, 32));
