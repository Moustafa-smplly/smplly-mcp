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
