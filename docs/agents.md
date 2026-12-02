---
title: Agent access — MCP endpoint and CLI
type: guide
area: platform
status: active
updated: 2026-12-02
tags:
  - agents
  - mcp
  - cli
---

# Agent access

A shop can be configured by an AI agent through `https://app.smplly.shop/mcp`, a stateless
JSON-RPC 2.0 endpoint that speaks MCP (`2025-06-18`). This page is written for the agent: what the
tools are, what order to call them, and what will be refused.

## Finding the server

Three documents, all public, all cacheable, none of them touching the database:

| URL | Standard | What it says |
| :--- | :--- | :--- |
| `https://app.smplly.shop/mcp/server-card` | MCP Server Cards (SEP-2127) | Endpoint, transport, protocol version, and the `Authorization` header to prompt for |
| `https://app.smplly.shop/.well-known/ai-catalog.json` | SEP-2127 AI Catalog | The domain → server entry, so a crawler that knows only `smplly.shop` finds the card |
| `https://app.smplly.shop/.well-known/oauth-protected-resource` | RFC 9728 | Resource, authorization server and the OIDC scopes it accepts; served at `…/oauth-protected-resource/mcp` and at `/mcp/.well-known/oauth-protected-resource` too |

A `401` from `/mcp` carries `WWW-Authenticate: Bearer realm="smplly", resource_metadata="…"` so a
client that guesses the URL can still discover the scheme. `authorization_servers` points at the
Supabase project's OAuth 2.1 server, which advertises authorize, token, JWKS and **dynamic client
registration** — so a compliant client can register itself and connect without a human pasting a
token.

Registry listing: `shop.smplly/shop` on the official MCP Registry
(`registry.modelcontextprotocol.io`), published with `mcp-publisher publish`. The keypair that proves
namespace control is held privately by smplly, never in this repository.

## Authentication

Two ways in, one authority behind them.

**OAuth 2.1 (preferred for clients).** Discover the authorisation server from the resource metadata,
register dynamically, then run an authorisation-code + PKCE flow. The merchant is redirected to
`https://app.smplly.shop/oauth/consent`, picks a shop and ticks the capabilities to grant, and the
token comes back with:

```json
{ "sub": "…", "client_id": "…", "tenant_id": "the approved shop", "agent_scopes": ["catalog:write"], "agent": true }
```

`tenant_id` and `agent_scopes` are injected by an access-token hook from the approved grant, because
Supabase's OAuth server only accepts OIDC scopes and cannot carry our commerce scopes. Read them;
do not assume a scope name travelled.

**Installing is a conversation, not a config file.** `initialize` returns the whole flow in
`instructions`, and `https://smplly.shop/llms.txt` repeats it for humans: OAuth first (PKCE, merchant
approves on `/oauth/consent`), shop token second (More → Agent access). A 401 body names both routes;
`WWW-Authenticate` carries `resource_metadata` so a compliant client can discover the authorization
server without being told.

**No shop yet?** The consent screen offers *"+ Create a new shop with this agent"* and asks for a name
and address — the merchant types them, not you, and no extra scope is requested for it. The grant
starts *pending*: the token carries `shop_pending: true` and no `tenant_id`, and every tool except
`create_shop` refuses with "No shop yet for this connection". Call `create_shop` (arguments optional —
the merchant's typed values are the defaults), then refresh the token; the new one names the shop and
the rest of the surface opens up.

**Request OIDC scopes only — `openid profile email` (plus `offline_access` if you need a refresh
token).** Supabase, the authorization server, rejects anything else with
`error=invalid_request "unsupported scope"`, and a compliant client is required to request whatever
the protected-resource metadata advertises. That metadata therefore lists *only* those OIDC values;
`catalog:write`, `orders:read` and friends are capabilities the merchant ticks on the consent screen,
and they reach you as the `agent_scopes` claim. Requesting a commerce scope is how a client
convinces itself that OAuth is broken and a human must paste a token instead.

**Bearer shop token (scripts, CI, the CLI).** The owner mints one in **More → Agent access**:

```
Authorization: Bearer smplly_agent_…
```

Both are re-checked on every call — revocation, membership and the tenant's entitlement — so a
revoked grant or token stops the next request, not the next expiry.

Whichever credential you carry, it identifies the shop and grants nothing by itself: every write still
passes the merchant app's own permission, entitlement and input-limit checks, so a credential can only
ever be narrower than the human who approved it. A session cookie is deliberately **not** accepted —
only a bearer works, so a stray browser request cannot drive a shop.

## Scopes

| Scope | Grants |
| :--- | :--- |
| `catalog:read` | `list_products`, `get_product` |
| `catalog:write` | `create_product`, `update_product`, `create_media_upload`, `import_products_csv` |
| `orders:read` | `list_orders`, `get_order` |
| `customers:read` | (reserved) |
| `settings:write` | `update_store_settings` |

`get_shop_profile` needs no scope — it is the handshake.

## Tools

| Tool | Does |
| :--- | :--- |
| `get_shop_profile` | Shop name, slug, currency, plan, counts, this token's scopes and expiry |
| `list_products` | 50 max per page, keyset cursor via `nextCursor` |
| `get_product` | One product with its variants |
| `create_product` | Creates a **draft** by default; `apply:false` returns the operation without writing |
| `update_product` | Patches writable fields; `expectedVersion` rejects a stale write with `CONFLICT` |
| `list_orders`, `get_order` | Order header, totals, customer, payment status |
| `create_media_upload` | A 10-minute PUT URL; the bytes come back optimised |
| `import_products_csv` | Parses a catalogue CSV server-side and reports what it would do |
| `update_store_settings` | Announcement, brand, shipping, tax, currency — never payments or tracking |

## The order that works

1. `get_shop_profile` — confirm the shop, currency and scopes.
2. `update_store_settings` with `apply:false` — set the headline and shipping basics, review the diff.
3. `create_media_upload` per image, then `PUT` the bytes, then keep the returned `url` / `thumbUrl`.
4. `create_product` with `apply:false`, read the operation, then `apply:true`. Products land as
   `draft`; publish with `update_product { "status": "active" }` once the owner has seen them.
5. Re-read with `list_products` to confirm what landed.

## Rules the endpoint enforces

- **Writes are dry runs unless `apply: true`.** Never assume a call wrote something; the response
  says `dryRun` or `applied`.
- **Creates default to `draft`.** Publishing is a separate, deliberate call.
- **Concurrency is optimistic.** `update_product` without `expectedVersion` overwrites the latest
  row; with it, a changed row returns `CONFLICT` and nothing is written.
- **Limits come from the merchant app, not from this document.** Titles, descriptions, prices, image
  URLs and counts are validated server-side; a refusal names the field.
- **No deletes.** There is no delete scope and no delete tool. Products are archived by the merchant.
- **Rate limits** are 60 reads/min and 20 writes/min per token; a 429 carries `Retry-After` and a
  `RATE_LIMITED` error. Back off, do not retry in a loop.
- **Errors are codes, not prose:** `UNAUTHORIZED`, `EXPIRED`, `FORBIDDEN`, `UNKNOWN_TOOL`,
  `UNKNOWN_SCOPE`, `VALIDATION`, `CONFLICT`, `TOO_MANY_OPS`, `RATE_LIMITED`, `TENANT_READ_ONLY`.

## Example

```bash
curl -sS https://app.smplly.shop/mcp \
  -H "authorization: Bearer $SMPLLY_TOKEN" \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"create_product","arguments":{
        "nameEn":"Warak Enab","nameAr":"ورق عنب","basePrice":220,"apply":false}}}'
```

## The CLI

`packages/cli` is the same endpoint from a terminal — no second protocol, so a bug you see in the CLI
is a bug an MCP client sees.

```bash
smplly login --token smplly_agent_…     # stored 0600, verified before saving
smplly doctor                           # shop, scopes, expiry, storefront URL
smplly products list --limit 10
smplly media upload photo.jpg           # prints url + thumbnail, already WebP
smplly settings update --file s.json    # dry run; add --apply to write
smplly mcp config                       # paste-ready client entry
```

Every write is a dry run until `--apply`, exactly like the endpoint.

## Audit

Each write batch lands one `admin_audit_log` row with `actor_type='agent'`, the token id and name,
and a `before`/`after` pair per operation. Settings writes record `agent_settings`. "Which agent
did this?" is always answerable.
