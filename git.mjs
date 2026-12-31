/** Reads a Magento's repository, with the key the run was given for it. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addressOf } from './project.mjs';

/**
 * GitHub's own host keys, as https://api.github.com/meta gives them. Another
 * host's is taken as it is met.
 */
const GITHUB_HOST = 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl\n';

/**
 * Clones the branch's latest commit into a folder. Says nothing where it did,
 * and otherwise `missing-key`, `refused` or `no-branch`. `bare` leaves the
 * files out, for a look at one or two of them.
 */
export function cloned(repository, branch, folder, { bare = false } = {}) {
  const key = process.env.MAGENTO_REPOSITORY_KEY ?? '';
  const keys = mkdtempSync(path.join(os.tmpdir(), 'magento-key-'));
  try {
    const file = path.join(keys, 'key');
    writeFileSync(file, `${key.trim().replaceAll('\r', '')}\n`, { mode: 0o600 });
    writeFileSync(path.join(keys, 'hosts'), GITHUB_HOST);
    const git = (...args) =>
      execFileSync('git', args, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'inherit'],
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          GIT_TERMINAL_PROMPT: '0',
          GIT_SSH_COMMAND: `ssh -i "${file}" -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="${path.join(keys, 'hosts')}"`,
        },
      });
    // A key that is not needed is no reason to fail: a public repository is read without one.
    const address = [key === '' ? null : addressOf(repository, true), addressOf(repository, false)].find((one) => {
      if (one === null) return false;
      try {
        git('ls-remote', '--', one, 'HEAD');
        return true;
      } catch {
        return false;
      }
    });
    if (address === undefined) return { problem: key === '' ? 'missing-key' : 'refused' };
    if (branch !== '' && git('ls-remote', '--heads', '--', address, `refs/heads/${branch}`).trim() === '')
      return { problem: 'no-branch' };
    git('clone', '--quiet', '--depth=1', ...(bare ? ['--no-checkout', '--filter=blob:none'] : []), ...(branch === '' ? [] : ['--branch', branch]), '--', address, folder);
    const read = (name) => {
      try {
        return git('-C', folder, 'show', `HEAD:${name}`);
      } catch {
        return null;
      }
    };
    return { problem: null, files: bare ? Object.fromEntries(['composer.json', 'composer.lock', 'auth.json'].map((name) => [name, read(name)])) : {} };
  } finally {
    rmSync(keys, { recursive: true, force: true });
  }
}
