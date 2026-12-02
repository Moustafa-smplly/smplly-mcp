# smplly MCP

The agent surface for a [smplly](https://smplly.shop) shop — an Egyptian social-commerce platform
for merchants selling on Instagram, TikTok and WhatsApp.

**Endpoint:** `https://app.smplly.shop/mcp` (JSON-RPC 2.0, MCP `2025-06-18`, Streamable HTTP)

## Discovery

| Document | URL |
| :--- | :--- |
| Server card (SEP-2127) | `https://app.smplly.shop/mcp/server-card` |
| AI catalog (SEP-2127) | `https://app.smplly.shop/.well-known/ai-catalog.json` |
| Protected resource metadata (RFC 9728) | `https://app.smplly.shop/.well-known/oauth-protected-resource` |
| Registry listing | `shop.smplly/shop` |

## What an agent can do

Ten tools: `get_shop_profile`, `list_products`, `get_product`, `create_product`, `update_product`,
`list_orders`, `get_order`, `create_media_upload`, `import_products_csv`, `update_store_settings`.

Every write is a **dry run until `apply: true`**, creates land as **drafts**, and every operation
passes the merchant app's own limits, permissions and audit log. There is no delete tool and no
delete scope.

## Authentication

Today: a bearer shop token the shop owner mints in the merchant app under **More → Agent access**.
It carries scopes (`catalog:read`, `catalog:write`, `orders:read`, `customers:read`,
`settings:write`), an expiry, and can be revoked at any moment.

A `401` returns `WWW-Authenticate: Bearer realm="smplly", resource_metadata="…"` so a client can
discover the scheme from the error alone.

OAuth 2.1 with dynamic client registration is in progress. Until it ships,
`authorization_servers` in the resource metadata is deliberately empty rather than pointing at a
flow that cannot complete.

## CLI

`packages/cli` talks to the same endpoint — no second protocol, so a bug reproduced there is a bug
an MCP client sees.

```bash
smplly login --token smplly_agent_…
smplly doctor
smplly products import catalogue.csv --apply
smplly media upload photo.jpg
```

## Docs

- [`docs/agents.md`](./docs/agents.md) — tool reference, call order, error codes
- [`docs/runbook.md`](./docs/runbook.md) — minting, revoking, auditing, troubleshooting

## Layout

```
server.json      registry metadata (published to registry.modelcontextprotocol.io)
docs/            agent-facing reference and the operator runbook
packages/cli/    the smplly command
```

The server itself runs as part of the closed-source smplly merchant app; this repository holds the
published metadata, the documentation an agent needs, and the CLI.
