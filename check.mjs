/**
 * Tries what a run needs and runs no test: reads the Magento's repository, a
 * download from each host that wants a login, the site, and its Admin's login.
 *
 *   node check.mjs <project> <profile> <file to write>
 */
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cloned } from './git.mjs';
import { codeOf, downloadsOf, loginFor, packageRepositoriesOf, settingsOf } from './project.mjs';

const PATIENCE_MS = 20_000;

/** The answer to a request, or null where none came. */
export const asked = (url, { headers = {}, ...rest } = {}) =>
  fetch(url, {
    headers: { 'User-Agent': 'mftf-studio-action', ...headers },
    signal: AbortSignal.timeout(PATIENCE_MS),
    ...rest,
  }).catch(() => null);

/** What a text holds as JSON, or null where it is none. */
export const json = (text) => {
  try {
    return JSON.parse(text ?? '');
  } catch {
    return null;
  }
};

/** Magento's host refuses a download to anything that is not Composer, whatever its login. */
const COMPOSER = { 'User-Agent': 'Composer/2 (mftf-studio-action)' };

/** Whether a host gives what is asked of it: as anyone, or signed in with the login the run was given. */
async function loginState(url, login) {
  const open = await asked(url, { method: 'HEAD', headers: COMPOSER });
  if (open?.ok) return 'open';
  if (login === null) return open === null ? 'unreachable' : 'missing';
  const mine = await asked(url, { method: 'HEAD', headers: { ...COMPOSER, Authorization: login } });
  return mine === null ? 'unreachable' : mine.ok ? 'ok' : 'refused';
}

/** Each host that wants a login for what Composer downloads, and what it said to the one given. A null `given` is a secret that holds no JSON. */
export async function loginsOf({ composer, lock, held, given }) {
  const auth = {};
  for (const kind of ['http-basic', 'bearer', 'github-oauth']) auth[kind] = { ...held[kind], ...given?.[kind] };
  const found = await Promise.all([
    ...downloadsOf(lock).map(async ({ host, url }) => ({ host, state: await loginState(url, loginFor(host, auth)) })),
    ...packageRepositoriesOf(composer).map(async (name) => {
      if ((await asked(`https://github.com/${name}`, { method: 'HEAD' }))?.ok) return { host: 'github.com', state: 'open' };
      const login = loginFor('github.com', auth);
      if (login === null) return { host: 'github.com', state: 'missing' };
      const mine = await asked(`https://api.github.com/repos/${name}`, { headers: { Authorization: login } });
      return { host: 'github.com', state: mine === null ? 'unreachable' : mine.ok ? 'ok' : 'refused' };
    }),
  ]);
  const wanted = new Map();
  // One repository of a host that is refused is what the host is said to be.
  for (const { host, state } of found)
    if (state !== 'open' && [undefined, 'ok'].includes(wanted.get(host))) wanted.set(host, state);
  return [...wanted].map(([host, state]) => ({ host, state: given === null ? 'unreadable' : state }));
}

/** The site's address, and the header for a name and password it can carry. */
function siteAt(address) {
  const url = new URL(address);
  const headers =
    url.username === ''
      ? {}
      : { Authorization: `Basic ${Buffer.from(`${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`).toString('base64')}` };
  url.username = url.password = '';
  return { url, headers };
}

export async function siteState(address) {
  if (address === '') return { state: 'missing' };
  if (!URL.canParse(address)) return { state: 'unreachable' };
  const { url, headers } = siteAt(address);
  const answer = await asked(url, { headers });
  if (answer === null) return { state: 'unreachable' };
  return answer.ok ? { state: 'ok' } : { state: 'refused', status: answer.status };
}

/** Whether the Admin takes the login, with the second factor where it asks for one. */
export async function adminState(address, { username, password, secret }) {
  if (username === '' || password === '') return 'missing';
  const { url, headers } = siteAt(address);
  const base = url.href.replace(/\/?$/, '/');
  const post = (at, body) =>
    asked(`${base}rest/V1/${at}`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const plain = await post('integration/admin/token', { username, password });
  if (plain?.ok) return 'ok';
  const { message } = json(await plain?.text().catch(() => '')) ?? {};
  // Anything but Magento's own words is something in front of it answering.
  if (typeof message !== 'string') return 'no-answer';
  if (!/2fa|two-factor/i.test(message)) return plain.status === 401 ? 'refused' : 'no-answer';
  if (secret === '') return 'no-second-factor';
  const second = await post('tfa/provider/google/authenticate', { username, password, otp: await codeOf(secret) });
  return second === null ? 'no-answer' : second.ok ? 'ok' : 'second-factor-refused';
}

async function check(project, profile) {
  const { application, repository, branch, site } = settingsOf(project, profile);
  const magento = application !== 'other';
  const found = { repository: null, logins: [], site: await siteState(site), admin: null };
  if (magento && repository !== '') {
    const folder = mkdtempSync(path.join(os.tmpdir(), 'magento-look-'));
    try {
      const { problem, files } = cloned(repository, branch, folder, { bare: true });
      found.repository = problem ?? (files['composer.json'] === null ? 'no-composer' : 'ok');
      if (found.repository === 'ok')
        found.logins = await loginsOf({
          composer: json(files['composer.json']) ?? {},
          lock: json(files['composer.lock']) ?? {},
          held: json(files['auth.json']) ?? {},
          given: (process.env.COMPOSER_AUTH ?? '') === '' ? {} : json(process.env.COMPOSER_AUTH),
        });
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }
  if (magento) {
    const { MAGENTO_ADMIN_USERNAME: username = '', MAGENTO_ADMIN_PASSWORD: password = '', OTP_SHARED_SECRET: secret = '' } = process.env;
    const reached = found.site.state === 'ok';
    found.admin = username !== '' && password !== '' && !reached ? 'no-answer' : await adminState(site, { username, password, secret });
  }
  return found;
}

const SAID = {
  ok: 'Ready',
  missing: 'Missing',
  'missing-key': 'Could not be read without a key',
  refused: 'Refused',
  'no-branch': 'Has no such branch',
  'no-composer': 'Holds no Magento',
  'no-second-factor': 'OTP_SHARED_SECRET is missing',
  'second-factor-refused': 'OTP_SHARED_SECRET was refused',
  'no-answer': 'Could not be tried',
  unreadable: 'COMPOSER_AUTH holds no JSON',
  unreachable: 'Not reached',
};

if (process.argv[1] === import.meta.filename) {
  const [project, profile, file] = process.argv.slice(2);
  const found = await check(project, profile);
  writeFileSync(file, JSON.stringify(found));
  const rows = [
    ...(found.repository === null ? [] : [['Magento\'s repository', found.repository]]),
    ...found.logins.map(({ host, state }) => [host, state]),
    ['Instance under test', found.site.state],
    ...(found.admin === null ? [] : [['Admin login', found.admin]]),
  ];
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    ['### Check, no test was run', '', '| Needed | State |', '| --- | --- |', ...rows.map(([what, state]) => `| ${what} | ${SAID[state]} |`), ''].join('\n'),
  );
}
