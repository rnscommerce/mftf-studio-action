/** What a project's profile and the secrets a run was given say of the Magento it tests. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** The values of a `.env` file, without the quotes one can carry. */
export function envIn(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const [, key, value] = /^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line) ?? [];
    if (key !== undefined) values[key] = /^(['"])(.*)\1$/.exec(value)?.[2] ?? value;
  }
  return values;
}

/** The profile's settings, each given to the run by its name first. The default profile is the first by name, as in Studio. */
export function settingsOf(project, profile, given = process.env) {
  const profiles = path.join(project, '.studio/profiles');
  const held = (name) => path.join(profiles, name, '.env');
  const first = existsSync(profiles) ? readdirSync(profiles).sort().find((name) => existsSync(held(name))) : undefined;
  const file = held(profile || first || 'default');
  const values = existsSync(file) ? envIn(readFileSync(file, 'utf8')) : {};
  const setting = (key) => (given[key] || values[key] || '').trim();
  return {
    application: setting('STUDIO_APPLICATION'),
    repository: setting('STUDIO_MAGENTO_REPOSITORY'),
    branch: setting('STUDIO_MAGENTO_BRANCH'),
    site: setting('MAGENTO_BASE_URL'),
  };
}

/** The address Git reads a repository from: over SSH where there is a key for it, over HTTPS where GitHub's has none. */
export function addressOf(repository, keyed) {
  const [, host, name] =
    /^https?:\/\/(?:[^/@]*@)?([^/:]+)\/(.+?)(?:\.git)?\/?$/i.exec(repository) ??
    /^(?:ssh:\/\/)?git@([^/:]+)[:/](.+?)(?:\.git)?\/?$/i.exec(repository) ??
    [];
  if (host === undefined) return repository;
  if (keyed) return `git@${host}:${name}.git`;
  return host.toLowerCase() === 'github.com' ? `https://github.com/${name}.git` : repository;
}

/** The header that signs in to a host, from Composer's own `auth.json`, or null where it has no login for it. */
export function loginFor(host, auth) {
  const basic = auth['http-basic']?.[host];
  if (basic !== undefined)
    return `Basic ${Buffer.from(`${basic.username}:${basic.password}`).toString('base64')}`;
  const bearer = auth.bearer?.[host] ?? auth['github-oauth']?.[host];
  return bearer === undefined ? null : `Bearer ${bearer}`;
}

const PUBLIC = ['github.com', 'api.github.com', 'codeload.github.com', 'gitlab.com', 'bitbucket.org', 'api.bitbucket.org', 'repo.packagist.org', 'packagist.org'];

/**
 * What Composer downloads from anywhere but the public hosts, one address a
 * host. An edition of Magento's own first: a login can be taken for a module
 * and refused for that.
 */
export function downloadsOf(lock) {
  const found = new Map();
  const packages = [...(lock.packages ?? [])].sort(
    (a, b) => Number(/^magento\/product-/.test(b.name)) - Number(/^magento\/product-/.test(a.name)),
  );
  for (const { dist } of packages) {
    if (!/^https?:/.test(dist?.url ?? '')) continue;
    const { host } = new URL(dist.url);
    if (!PUBLIC.includes(host) && !found.has(host)) found.set(host, dist.url);
  }
  return [...found].map(([host, url]) => ({ host, url }));
}

/** The repositories on GitHub that composer.json takes packages from, as `owner/name`. */
export function packageRepositoriesOf(composer) {
  const urls = Object.values(composer.repositories ?? {}).map((one) => one?.url ?? '');
  return urls.flatMap((url) => /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url)?.[1] ?? []);
}

/** The code an authenticator app shows for a secret now. */
export async function codeOf(secret, now = Date.now()) {
  const { createHmac } = await import('node:crypto');
  const bits = [...secret.toUpperCase().replace(/[\s=]/g, '')]
    .map((ch) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(ch).toString(2).padStart(5, '0'))
    .join('');
  const key = Buffer.from(bits.match(/.{8}/g)?.map((byte) => parseInt(byte, 2)) ?? []);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30_000)));
  const hash = createHmac('sha1', key).update(counter).digest();
  const at = hash[19] & 15;
  return String((hash.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
