# smplly MCP

The agent surface for a [smplly](https://smplly.shop) shop — an Egyptian social-commerce platform
for merchants selling on Instagram, TikTok and WhatsApp.

**Endpoint:** `https://app.smplly.shop/mcp` (JSON-RPC 2.0, MCP `2025-06-18`, Streamable HTTP)

## Connect

Two ways in. **OAuth is the one to use** — it is also the only way a merchant who owns no shop yet
can let an agent build the first one. Both paths end at the same endpoint with the same tools.

### 1. OAuth (recommended)

1. **Register a client.** Dynamic client registration is open
   (`https://nxijuvejwedsyxqyiwnw.supabase.co/auth/v1/oauth/clients/register`), or use your
   platform's built-in connector and skip to step 2.
2. **Authorize.** Send the user to
   `https://nxijuvejwedsyxqyiwnw.supabase.co/auth/v1/oauth/authorize` with `response_type=code`,
   `code_challenge_method=S256` and `scope=openid profile email`.

   > Do **not** request commerce scopes (`catalog:write`, `orders:read`, …): the authorization server
   > answers `error=invalid_request "unsupported scope"` and the flow dies before the merchant sees
   > anything. Only `openid`, `profile`, `email` and `offline_access` are requestable — which is
   > exactly what `/.well-known/oauth-protected-resource` advertises. The merchant chooses
   > capabilities on smplly's consent screen instead, and those land in the `agent_scopes` claim.

3. **The merchant approves.** They sign in at `https://app.smplly.shop` and land on
   `/oauth/consent`: pick a shop, tick what the agent may do, press **Allow**. Nothing is granted
   before that press, and they can revoke from **More → Agent access** afterwards.
4. **Exchange and call.** `POST .../auth/v1/oauth/token`, then send
   `Authorization: Bearer <access_token>`. The token already carries `tenant_id`, `tenant_slug`,
   `agent:true` and `agent_scopes` — there is no tenant parameter to pass.

**No shop yet?** A new merchant's grant is *pending*: the token says `shop_pending: true`, the
consent screen collects a shop name and address, and `create_shop` is the only tool that works until
it is called. After that, refresh the token — the new one names the shop and everything else opens.

### 2. Shop token

If no OAuth flow is possible, the shop owner opens **More → Agent access** in the merchant app and
mints a token with the scopes and an expiry they choose (1–365 days), then hands it over. Same
endpoint, same tools; the token fixes which shop is addressed.

### When it refuses

| Response | What it means |
| :--- | :--- |
| `401` | No credential, an expired one, or a grant the merchant revoked |
| `403` `agent_access_disabled` | The shop has agent access switched off |
| `403` `FORBIDDEN` + "no shop yet" | The grant is pending — call `create_shop` first |

A `401` carries `WWW-Authenticate: Bearer realm="smplly", resource_metadata="…"`, so a compliant
client discovers the authorization server from the error alone.

## What an agent can do

Eleven tools: `create_shop`, `get_shop_profile`, `list_products`, `get_product`, `create_product`,
`update_product`, `list_orders`, `get_order`, `create_media_upload`, `import_products_csv`,
`update_store_settings`.

Every write is a **dry run until `apply: true`**, creates land as **drafts**, and every operation
passes the merchant app's own limits, permissions and audit log. There is no delete tool and no
delete scope. `initialize` returns this whole flow in `instructions`, so a client that reads the
handshake knows what to do before it holds a token.

## Discovery

| Document | URL |
| :--- | :--- |
| Server card (SEP-2127) | `https://app.smplly.shop/mcp/server-card` |
| AI catalog (SEP-2127) | `https://app.smplly.shop/.well-known/ai-catalog.json` |
| Protected resource metadata (RFC 9728) | `https://app.smplly.shop/.well-known/oauth-protected-resource` |
| Platform guide for agents | `https://smplly.shop/llms.txt` |
| Registry listing | `shop.smplly/shop` |

## CLI

`packages/cli` talks to the same endpoint — no second protocol, so a bug reproduced there is a bug
an MCP client sees.

```bash
smplly login                      # verifies tools/list before saving, writes 0600 config
smplly doctor                     # endpoint, token, shop, scopes
smplly products list
smplly products import catalogue.csv --apply
smplly media upload photo.jpg
smplly mcp config                 # prints the connector snippet
```

## Docs

- [`docs/agents.md`](./docs/agents.md) — tool reference, call order, error codes, write safety
- [`docs/runbook.md`](./docs/runbook.md) — granting, revoking, auditing, troubleshooting

## Layout

```
server.json      registry metadata (published to registry.modelcontextprotocol.io)
docs/            agent-facing reference and the operator runbook
packages/cli/    the smplly command
```

The server itself runs as part of the closed-source smplly merchant app; this repository holds the
published metadata, the documentation an agent needs, and the CLI.
