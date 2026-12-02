---
title: Agent access — operator runbook
type: runbook
area: platform
status: active
updated: 2026-12-02
tags:
  - agents
  - mcp
  - operations
---

# Agent access — runbook

How an agent gets into a shop, how to take it back out, and what to check when it says no.
Agent-facing documentation (tool list, call order) is [`../AGENTS.md`](../AGENTS.md).

## The two switches

Access needs **both**, and either one alone is inert:

| Switch | Where | Effect |
| :--- | :--- | :--- |
| `tenant_entitlements.has_agent_access` | admin console → tenant → entitlements | Without it every call returns `403 Agent access is not enabled for this shop` |
| a token on the tenant | merchant app → More → Agent access | Identifies the tenant and narrows the scopes |

Minting is **owner-only** and carries `assertEstablishedSession` — the same 30-minute session /
trusted-device rule as ownership transfer. A staff membership can see nothing on that screen and is
refused by the API.

## Mint

More → Agent access → name it, pick scopes, pick 30 / 90 / 365 days → **Create token**.

The plaintext appears **once**, with a copy button. Only `sha256(token)` is stored, so a lost token is
replaced, never recovered.

Scopes and what they cost:

| Scope | Reach |
| :--- | :--- |
| `catalog:read` | read products |
| `catalog:write` | create/update products, upload images, import CSV |
| `orders:read` | read orders |
| `settings:write` | announcement, brand, shipping, tax, currency — never payments or tracking |

`settings:write` maps to `billing` in the permission table on purpose: a settings token cannot write
products, and a catalogue token cannot write settings.

## Revoke

Same screen → **Revoke**. It is immediate: the endpoint re-reads the token row on every request and
the upload route re-checks it on every PUT, so an in-flight agent starts failing with `401 Token not
recognised` on its next call. Tickets minted before the revoke stop working too.

Revoking the token does **not** clear `has_agent_access`; turn that off too if the shop should not
offer agent access again.

## Audit

Every write batch writes one `admin_audit_log` row:

```sql
select id, created_at, actor_type, action, entity_type, metadata->>'tokenName' as token, metadata->>'tokenId' as token_id
from public.admin_audit_log
where tenant_id = '<tenant>' and action in ('agent_batch','agent_settings')
order by created_at desc;
```

`before`/`after` hold the per-operation pre-image and post-image, so a wrong write is reconstructible.

## Rate limits

60 reads/min and 20 writes/min per token, keyed on the token id. A 429 carries `Retry-After: 60` and
a JSON-RPC `RATE_LIMITED` error. Limits live in `lib/agent/limits.ts` with Cloudflare bindings
`AGENT_READ_LIMITER` / `AGENT_WRITE_LIMITER`, and an in-isolate fallback so local dev is not open.

## Failure modes, in the order you will meet them

| Symptom | Cause | Fix |
| :--- | :--- | :--- |
| `307` redirect to `/login` | `/mcp` dropped out of `appPublic` / `mfaExempt` in `proxy.ts` | restore both entries |
| `401 Token not recognised` | revoked, expired, or hash mismatch | mint a new token |
| `403 Agent access is not enabled for this shop` | entitlement off | admin console → entitlements |
| `403 FORBIDDEN: this token may not change settings` | token lacks `settings:write` | mint with the scope |
| `CONFLICT` on update | `expectedVersion` is stale | re-read, retry |
| `429 RATE_LIMITED` | over the budget | back off a minute |
| Upload stored at full size (`optimised:false`) | Images binding missing or the encode failed | response carries `optimiseReason` |

## OAuth clients

A merchant can approve an MCP client once instead of pasting a token. The flow:

1. The client reads `/.well-known/oauth-protected-resource`, finds the Supabase issuer, registers
   itself (DCR) and sends the browser to `/oauth/authorize`.
2. Supabase redirects to `https://app.smplly.shop/oauth/consent?authorization_id=…`.
3. The consent page asks which **shop** and which **capabilities**, then `POST /api/agent/oauth/approve`
   records a grant and only then approves the authorisation.
4. The token carries `tenant_id` + `agent_scopes`, injected by the access-token hook.

**Two things must stay enabled** for that to work:

- Authentication → OAuth Server: "Enable the Supabase OAuth Server" **and** "Allow Dynamic OAuth Apps",
  with Authorization Path `/oauth/consent`.
- Authentication → Hooks → *Customize Access Token (JWT) Claims* → Postgres function →
  `public.custom_access_token_hook`. Without it a token is issued with **no** `tenant_id` claim and
  `/mcp` refuses it with "not an agent token" — the client looks connected and does nothing.

`AGENT_CLAIMS_SECRET` is a worker secret kept for the HTTP-hook variant
(`POST /api/auth/agent-claims`, same logic); the Postgres hook does not need it.

### A merchant with no shop yet

A new signup has nothing to hand over, so the consent screen offers **"+ Create a new shop with this
agent"** instead of a shop list. Approving writes a **pending** grant: `tenant_id` and `token_id` are
NULL (a token must name a shop, so it is minted at the moment one exists), and the token carries
`shop_pending: true` with the scopes, including `shop:create`.

The client then calls `create_shop`. It runs `create_tenant` as the granting user, binds the grant to
the new shop, mints the token row and records `agent_shop_created`. The token it already holds still
says `shop_pending`, so the client must refresh; the refreshed token names the shop and everything else
works.

- The name and address typed on the consent screen are stored as `agent_oauth_grants.pending_shop` and
  used as the defaults, so an agent does not have to invent them.
- `shop:create` is stripped from the shop-scoped token and from the claim once the grant is bound: it
  names an event, not a standing right.
- Re-consenting a bound connection into the pending state revokes the token it held — switching intent
  cannot leave the old access alive.
- `protect_last_owner()` blocks deleting a tenant through its owner membership; closing a test shop is
  `update tenants set status = 'closed'`, not a delete.

### Grants

```sql
select g.user_id, g.client_id, g.client_name, t.slug, g.scopes, g.created_at, g.revoked_at
from public.agent_oauth_grants g join public.tenants t on t.id = g.tenant_id
order by g.created_at desc;
```

- **One grant per (user, client).** Re-consenting to a different shop replaces it, and the token from
  before then fails with "names a different shop than the current approval" — deliberate, because
  acting on the wrong shop silently is worse than asking the client to reconnect.
- **Revoke** with `update public.agent_oauth_grants set revoked_at = now() where id = …`, or revoke the
  token row (`agent_tokens.revoked_at`). Either stops the next request; both are re-checked per call.
- The grant mints a real `agent_tokens` row whose **plaintext is never kept** — it exists so the
  existing permission path has something to validate, not to be presented as a bearer.
- Removing the member from the shop also stops the grant: membership is re-checked every call.

### Why the scopes are ours, not the client's

Supabase rejects `catalog:write` at `/authorize` with `unsupported scope`. OIDC scopes describe user
identity, not database access. So the merchant's ticks on the consent screen are stored as the grant's
`scopes` (and the minted token row's `scopes`), and travel in the token as `agent_scopes`. A client
that asks for `catalog:write` as an OAuth scope is simply wrong and will be refused upstream.

## Publishing to the MCP Registry

The listing is `shop.smplly/shop`, verified by a **DNS** TXT record at the apex of `smplly.shop`
(`v=MCPv1; k=ed25519; p=…`) rather than by a GitHub account — the domain is the thing we control.

- Signing key: `~/.config/smplly/mcp-registry-key.hex` (hex, 0600), public key derived from
  `~/.config/smplly/mcp-registry-key.pem`. **Never commit either.** Losing the key is not fatal:
  generate a new pair, replace the TXT record (delete the old one first — a stale record is tried
  first and looks like a signature failure), then `mcp-publisher login dns --domain smplly.shop
  --private-key-file …`.
- `server.json` at the repo root is the published document; `mcp-publisher validate` before every
  publish. The registry rejects a description over 100 characters.
- **Bump `version` for every publish.** The registry keeps versions; re-publishing the same version
  is rejected.
- The registry is in **preview** — data resets are possible. `server.json` and the DNS record are
  the source of truth, so a reset costs one publish.

The card, catalog and RFC 9728 document served from the app are generated in
`lib/agent/discovery.ts`, so the endpoint URL and scope list cannot drift from the server that
enforces them.

## Local development

`/mcp` works under `next dev` with a real token, but the Images binding is absent, so agent uploads
are stored as sent (`optimiseReason: "no IMAGES binding"`). Everything else — tokens, scopes,
batches, audit — is real, because it is database behaviour.

## Rotation

Tokens are per-agent, so rotate by minting a new one and revoking the old — there is no shared secret
to change. The CLI reads `SMPLLY_TOKEN` first, so a rotation on a CI runner is an env update.
