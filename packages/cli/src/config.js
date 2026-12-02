import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Where the token lives.
 *
 * A token is standing access to a shop, so it is not a flag you pass on every command and it never
 * goes in a shell history: `smplly login` takes it once and writes a 0600 file the OS itself will
 * refuse to show another user. `SMPLLY_TOKEN` overrides the file for CI, where a file would be worse.
 */

export const DEFAULT_ENDPOINT = 'https://app.smplly.shop/mcp';

export function configPath() {
  if (process.env.SMPLLY_CONFIG) return process.env.SMPLLY_CONFIG;
  const base = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(base, 'smplly', 'config.json');
}

export function readConfig() {
  try {
    const raw = readFileSync(configPath(), 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeConfig(config) {
  const path = configPath();
  mkdirSync(join(path, '..'), { recursive: true, mode: 0o700 });
  // Write, then chmod: mkdir mode is subject to umask, chmod is not.
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
  return path;
}

/** Token precedence: env (CI) → config file (human). Returns `{ token, endpoint, source }`. */
export function resolveAuth() {
  const config = readConfig() ?? {};
  const envToken = process.env.SMPLLY_TOKEN?.trim();
  const endpoint =
    process.env.SMPLLY_ENDPOINT?.trim() || config.endpoint || DEFAULT_ENDPOINT;

  if (envToken) return { token: envToken, endpoint, source: 'SMPLLY_TOKEN' };
  if (typeof config.token === 'string' && config.token) {
    return { token: config.token, endpoint, source: configPath() };
  }
  return { token: null, endpoint, source: null };
}
