import assert from 'node:assert/strict';
import test from 'node:test';

import { parseArgs } from '../bin/smplly.js';

test('flags take the next token, booleans stand alone', () => {
  const { flags, args } = parseArgs([
    'products',
    'list',
    '--limit',
    '5',
    '--json',
  ]);
  assert.deepEqual(args, ['products', 'list']);
  assert.equal(flags.limit, '5');
  assert.equal(flags.json, true);
});

test('--key=value works and repeated flags collect', () => {
  const { flags } = parseArgs([
    'products',
    'create',
    '--name=Khalatat',
    '--image',
    'a.webp',
    '--image',
    'b.webp',
  ]);
  assert.equal(flags.name, 'Khalatat');
  assert.deepEqual(flags.image, ['a.webp', 'b.webp']);
});

test('a flag followed by another flag stays boolean', () => {
  const { flags } = parseArgs(['products', 'create', '--apply', '--draft']);
  assert.equal(flags.apply, true);
  assert.equal(flags.draft, true);
});

test('positionals survive flag interleaving', () => {
  const { args } = parseArgs([
    '--apply',
    'products',
    'update',
    'p-1',
    '--file',
    'x.json',
  ]);
  assert.deepEqual(args, ['products', 'update', 'p-1']);
});
