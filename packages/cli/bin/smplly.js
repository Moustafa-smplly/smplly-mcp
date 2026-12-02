#!/usr/bin/env node
import { pathToFileURL } from 'node:url';

import {
  doctor,
  login,
  mcp,
  media,
  orders,
  products,
  settings,
  shop,
} from '../src/commands/index.js';

/**
 * Argument parsing, kept in one place and dead simple: `--flag value`, `--flag=value`, `--bool`,
 * and repeated flags collapse into arrays (`--image a --image b`). Anything that is not a flag is a
 * positional, and the first two positionals are command and subcommand.
 */
// Flags that are always booleans. Without this, `--apply products update p1` would swallow
// "products" as the value of --apply — a mistake that only shows up as a confusing "unknown command".
const BOOLEAN_FLAGS = new Set([
  'apply',
  'json',
  'draft',
  'active',
  'help',
  'yes',
  'quiet',
  'verbose',
]);

export function parseArgs(argv) {
  const flags = {};
  const args = [];

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) {
      args.push(token);
      continue;
    }

    const equals = token.indexOf('=');
    if (equals > 0) {
      const key = token.slice(2, equals);
      flags[key] = token.slice(equals + 1);
      continue;
    }

    const key = token.slice(2);
    const next = argv[index + 1];
    if (
      !BOOLEAN_FLAGS.has(key) &&
      next !== undefined &&
      !next.startsWith('--')
    ) {
      // Repeated flags collect; a single use stays a string.
      const existing = flags[key];
      flags[key] = existing === undefined ? next : [].concat(existing, next);
      index += 1;
    } else {
      flags[key] = true;
    }
  }

  return { flags, args };
}

const USAGE = `smplly — a shop from the terminal

  smplly login --token <token> | --token -        store a token (0600), verify it first
  smplly doctor [--json]                         shop, scopes, expiry, storefront URL
  smplly shop info [--json]                      the raw profile

  smplly products list [--limit 20] [--cursor x] [--json]
  smplly products get <id> [--json]
  smplly products create --name "..." --price 199 [--description "..."] [--image url] [--apply]
  smplly products import <file.csv> [--apply]     parse server-side, match or create
  smplly products update <id> --file patch.json [--version N] [--apply]

  smplly orders list [--limit 20] [--since 2026-11-01] [--json]
  smplly orders get <number> [--json]

  smplly settings update --file settings.json [--apply]
  smplly media upload <file> [--folder products|brand]

  smplly mcp config [--json]                     paste-ready MCP client entry

Writes are dry runs unless --apply. Every call goes through the same endpoint, limits and audit log
an MCP agent goes through.`;

async function main() {
  const { flags, args } = parseArgs(process.argv.slice(2));
  const command = args[0];

  if (!command || flags.help || command === 'help') {
    console.log(USAGE);
    return 0;
  }

  const table = { login, doctor, shop, products, orders, settings, media, mcp };

  const handler = table[command];
  if (!handler) {
    console.error(`Unknown command: ${command}\n`);
    console.error(USAGE);
    return 2;
  }

  await handler(flags, args.slice(1));
  return 0;
}

// Only run when invoked directly: the tests import `parseArgs` from here, and a module-level `main()`
// would fire the CLI (and exit the test process) on import.
const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  main()
    .then((code) => process.exit(code ?? 0))
    .catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`✗ ${message}`);
      if (process.env.SMPLLY_DEBUG) console.error(error);
      process.exit(1);
    });
}
