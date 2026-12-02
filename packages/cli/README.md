# @smplly/cli

A shop from the terminal — the same MCP endpoint an AI agent uses, with no second protocol.

```bash
# from the repo
pnpm --filter @smplly/cli exec node bin/smplly.js --help

# or link it once
cd packages/cli && npm link
```

## Getting a token

More → **Agent access** in the merchant app → name, scopes, expiry → **Create token**.
The token is shown once (`smplly_agent_…`). Owner-only.

```bash
smplly login --token smplly_agent_…     # writes ~/.config/smplly/config.json, mode 0600
smplly login --token -                  # reads it from stdin instead
```

`SMPLLY_TOKEN` in the environment wins over the file, for CI.

## Commands

```bash
smplly doctor                              # shop, plan, scopes, expiry, storefront URL
smplly products list --limit 20 [--cursor x] [--json]
smplly products get <productId>
smplly products create --name "Warak Enab" --price 220 [--image URL] [--apply]
smplly products import catalogue.csv [--apply]
smplly products update <id> --file patch.json [--version 3] [--apply]
smplly orders list [--limit 20] [--since 2026-11-01]
smplly orders get <orderNumber>
smplly settings update --file settings.json [--apply]
smplly media upload photo.jpg [--folder products|brand]
smplly mcp config                          # paste-ready MCP client entry
```

Every write is a dry run until `--apply` — the endpoint defaults the same way, so a mistake costs a
call, not a catalogue.

## Why it goes through `/mcp`

- One authorisation path. Tokens, scopes, entitlements, rate limits and audit rows are the endpoint's,
  not a second implementation's.
- Zero drift: a tool added on the server appears here with no release.
- `media upload` optimises server-side, so CLI uploads land as WebP with a 480 px sibling — the same
  artefacts the browser produces.

## Tests

```bash
pnpm --filter @smplly/cli test
```
