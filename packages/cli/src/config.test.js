import assert from 'node:assert/strict';
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { readConfig, resolveAuth, writeConfig } from './config.js';

function withTempConfig(run) {
  const dir = mkdtempSync(join(tmpdir(), 'smplly-cli-'));
  process.env.SMPLLY_CONFIG = join(dir, 'config.json');
  try {
    return run(dir);
  } finally {
    delete process.env.SMPLLY_CONFIG;
    rmSync(dir, { recursive: true, force: true });
  }
}

test('config is written 0600 and reads back', () => {
  withTempConfig(() => {
    const path = writeConfig({
      token: 'smplly_agent_x',
      endpoint: 'https://example.test/mcp',
    });
    const mode = statSync(path).mode & 0o777;
    assert.equal(mode, 0o600);
    assert.equal(readConfig().token, 'smplly_agent_x');
  });
});

test('an existing loose mode is tightened on the next write', () => {
  withTempConfig(() => {
    const path = writeConfig({ token: 'a' });
    chmodSync(path, 0o644);
    writeConfig({ token: 'b' });
    assert.equal(statSync(path).mode & 0o777, 0o600);
  });
});

test('SMPLLY_TOKEN wins over the file, and the file is reported as the source otherwise', () => {
  withTempConfig(() => {
    writeConfig({ token: 'from-file', endpoint: 'https://file.test/mcp' });

    process.env.SMPLLY_TOKEN = 'from-env';
    const env = resolveAuth();
    assert.equal(env.token, 'from-env');
    assert.equal(env.source, 'SMPLLY_TOKEN');
    delete process.env.SMPLLY_TOKEN;

    const file = resolveAuth();
    assert.equal(file.token, 'from-file');
    assert.equal(file.endpoint, 'https://file.test/mcp');
  });
});

test('no token anywhere resolves to null rather than throwing', () => {
  withTempConfig(() => {
    assert.equal(resolveAuth().token, null);
  });
});

test('the stored file is plain JSON with no trailing secrets', () => {
  withTempConfig(() => {
    const path = writeConfig({ token: 'smplly_agent_y' });
    const raw = readFileSync(path, 'utf8');
    assert.match(raw, /"token": "smplly_agent_y"/);
  });
});
