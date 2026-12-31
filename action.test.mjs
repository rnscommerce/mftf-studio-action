import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { adminState, json, loginsOf, siteState } from './check.mjs';
import { cloned } from './git.mjs';
import { addressOf, codeOf, downloadsOf, envIn, packageRepositoriesOf, settingsOf } from './project.mjs';

const basic = (name, word) => `Basic ${Buffer.from(`${name}:${word}`).toString('base64')}`;
let server, at, host;
before(async () => {
  server = createServer((request, answer) => {
    let body = '';
    request.on('data', (part) => (body += part));
    request.on('end', () => {
      const say = (status, message) => answer.writeHead(status).end(JSON.stringify(message));
      const { username, password, otp } = body === '' ? {} : JSON.parse(body);
      // As repo.magento.com does.
      if (request.url === '/closed.zip' && !request.headers['user-agent'].startsWith('Composer/')) return say(403, {});
      if (request.url === '/closed.zip') return say(request.headers.authorization === basic('me', 'right') ? 200 : 401, {});
      if (request.url === '/staging/') return say(request.headers.authorization === basic('team', 'pass') ? 200 : 401, {});
      if (request.url === '/broken/') return say(503, {});
      if (request.url.endsWith('google/authenticate')) return say(/^\d{6}$/.test(otp) ? 200 : 401, 'token');
      if (request.url.startsWith('/wall/rest')) return answer.writeHead(403).end('<html>');
      if (request.url.endsWith('admin/token')) {
        if (password !== 'right') return say(401, { message: 'The account sign-in was incorrect' });
        return username === 'plain' ? say(200, 'token') : say(400, { message: 'Please use the 2fa provider-specific endpoints to obtain a token.' });
      }
      say(200, {});
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  host = `127.0.0.1:${server.address().port}`;
  at = `http://${host}/`;
});
after(() => server.close());

test('a profile is read as Studio reads it, and what the run was given wins', () => {
  assert.deepEqual(envIn('A=1\n# B=2\nexport C="x y"\r\nD=\'z\'\nE=a=b'), { A: '1', C: 'x y', D: 'z', E: 'a=b' });
  const project = mkdtempSync(path.join(os.tmpdir(), 'project-'));
  for (const name of ['b', 'a', 'empty']) mkdirSync(path.join(project, '.studio/profiles', name), { recursive: true });
  writeFileSync(path.join(project, '.studio/profiles/a/.env'), 'STUDIO_MAGENTO_BRANCH=one\nMAGENTO_BASE_URL=https://a/');
  writeFileSync(path.join(project, '.studio/profiles/b/.env'), 'STUDIO_MAGENTO_BRANCH=two');
  assert.equal(settingsOf(project, '', {}).branch, 'one');
  assert.equal(settingsOf(project, 'b', {}).branch, 'two');
  assert.equal(settingsOf(project, '', { MAGENTO_BASE_URL: 'https://b/' }).site, 'https://b/');
});

test('a repository is read over SSH with a key and over HTTPS without one', () => {
  for (const one of ['https://github.com/acme/shop', 'https://me@github.com/acme/shop.git', 'git@github.com:acme/shop.git', 'ssh://git@github.com/acme/shop.git']) {
    assert.equal(addressOf(one, true), 'git@github.com:acme/shop.git');
    assert.equal(addressOf(one, false), 'https://github.com/acme/shop.git');
  }
  assert.equal(addressOf('https://git.acme.com/a/b/shop.git', true), 'git@git.acme.com:a/b/shop.git');
  assert.equal(addressOf('git@git.acme.com:shop.git', false), 'git@git.acme.com:shop.git');
});

test('what Composer downloads is asked for once a host, an edition of Magento first', () => {
  const dist = (name, url) => ({ name, dist: { url } });
  assert.deepEqual(
    downloadsOf({ packages: [dist('magento/a', 'https://repo.magento.com/a.zip'), dist('x/y', 'https://api.github.com/z'), dist('magento/product-enterprise-edition', 'https://repo.magento.com/e.zip'), { name: 'meta' }] }),
    [{ host: 'repo.magento.com', url: 'https://repo.magento.com/e.zip' }],
  );
  assert.deepEqual(packageRepositoriesOf({ repositories: { a: { type: 'vcs', url: 'git@github.com:acme/one.git' }, b: { url: 'https://repo.magento.com/' }, 'packagist.org': false } }), ['acme/one']);
});

test('a second factor is the one an authenticator shows', async () => {
  // RFC 6238's own example.
  assert.equal(await codeOf('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59_000), '287082');
});

test('a login is said to be ready, refused or missing, and one nobody asks for is left out', async () => {
  const lock = { packages: [{ name: 'a', dist: { url: `${at}closed.zip` } }] };
  const state = async (given, held = {}) => (await loginsOf({ composer: {}, lock, held, given }))[0].state;
  const login = (password) => ({ 'http-basic': { [host]: { username: 'me', password } } });
  assert.equal(await state(login('right')), 'ok');
  assert.equal(await state({}, login('right')), 'ok');
  assert.equal(await state(login('wrong')), 'refused');
  assert.equal(await state({}), 'missing');
  assert.equal(await state(null), 'unreadable');
  assert.deepEqual(await loginsOf({ composer: {}, lock: { packages: [{ name: 'a', dist: { url: `${at}open.zip` } }] }, held: {}, given: {} }), []);
});

test('a file that is not there holds no JSON', () => {
  assert.equal(json(null), null);
  assert.equal(json('{'), null);
  assert.deepEqual(json('{"a":1}'), { a: 1 });
});

test('a site is reached, with the name and password its address can carry', async () => {
  assert.deepEqual(await siteState(at), { state: 'ok' });
  assert.deepEqual(await siteState(`${at}broken/`), { state: 'refused', status: 503 });
  assert.deepEqual(await siteState(`${at}staging/`), { state: 'refused', status: 401 });
  assert.deepEqual(await siteState(`http://team:pass@${host}/staging/`), { state: 'ok' });
  assert.deepEqual(await siteState('http://127.0.0.1:1/'), { state: 'unreachable' });
  assert.deepEqual(await siteState(''), { state: 'missing' });
});

test("the Admin's login is tried, and the second factor where it asks for one", async () => {
  const secret = 'GEZDGNBVGY3TQOJQ';
  const state = (over, where = at) => adminState(where, { username: 'plain', password: 'right', secret: '', ...over });
  assert.equal(await state({}), 'ok');
  assert.equal(await state({ password: 'wrong' }), 'refused');
  assert.equal(await state({ password: '' }), 'missing');
  assert.equal(await state({ username: 'two' }), 'no-second-factor');
  assert.equal(await state({ username: 'two', secret }), 'ok');
  assert.equal(await state({}, `${at}wall/`), 'no-answer');
});

test("a branch's latest commit is cloned, or two of its files looked at", () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'shop-'));
  const git = (...args) => execFileSync('git', ['-C', folder, '-c', 'user.name=a', '-c', 'user.email=a@b', ...args], { stdio: 'pipe' });
  git('init', '-qb', 'main');
  writeFileSync(path.join(folder, 'composer.json'), '{}');
  git('add', '.');
  git('commit', '-qm', 'one');
  const into = path.join(folder, 'into');
  const url = `file://${folder}`;
  assert.deepEqual(cloned(url, 'gone', into), { problem: 'no-branch' });
  assert.deepEqual(cloned(url, 'main', into, { bare: true }).files, { 'composer.json': '{}', 'composer.lock': null, 'auth.json': null });
  assert.equal(cloned(url, '', `${into}2`).problem, null);
  assert.deepEqual(cloned('file:///nowhere', '', into), { problem: 'missing-key' });
});
