# MCP Credential Authentication

> **Feature Area**: AI - MCP - Server (Auth - Credentials)
> **Schema**: `src/domain/models/process-env/mcp.ts`, `src/domain/models/app/auth/api-keys.ts`
> **E2E Spec**: `specs/ai/mcp/server-auth-tokens.spec.ts`

## US-AI-MCP-SERVER-AUTH-TOKENS: Authenticate MCP clients with revocable, user-bound API keys

**As a** Sovrium operator exposing an MCP surface to headless callers — a CI job, a scripted agent, a desktop MCP client that cannot complete an OAuth flow —
**I want to** issue each caller an API key that is hashed at rest, revocable on its own, and bound to a real user,
**so that** an MCP caller carries an identity: its reach is the owner's current role, every authorization tier including row-level scoping applies to it, and I can stop one caller without restarting the platform or affecting the others.

### How It Works

`/mcp` accepts two credentials, and selects the verifier from **which header** the request carries:

| Header                  | Credential             | Verified by                                                |
| ----------------------- | ---------------------- | ---------------------------------------------------------- |
| `x-api-key`             | Self-service API key   | Better Auth `api-key` plugin, via `auth.api.getSession()`  |
| `Authorization: Bearer` | OAuth 2.1 access token | OAuth resource-server handler (see `server-auth-oauth.md`) |

There is no strategy switch. Both credentials are Better Auth plugins, both require `app.auth`, and a request presents exactly one of them — so nothing is left for an operator to select, and there is no fallback chain in which a failure on the first path could mask the second.

The API-key path does not re-derive anything. It calls the same `auth.api.getSession()` every other Sovrium route calls, forwarding the request headers verbatim, so the key inherits **by construction**:

- **hashing at rest** — the stored column is a digest, never the issued value;
- **revocation** — `POST /api/auth/api-key/delete` takes effect on the next request;
- **expiry** — enforced by the plugin, not by MCP;
- **live role resolution** — the caller's role is the owner's _current_ `auth.user.role`, so a demotion narrows the key without re-issuing it;
- **ban suspension** — `rejectBannedOwner` (DEC-089) sits on the one hook every keyed request passes through, so a banned owner's key stops working at `/mcp` too, and an unban restores it.

An API key is issued through the client path (`POST /api/auth/api-key/create`, authenticated by the owner's session cookie), so its owner is forced server-side and cannot be supplied by the caller. See `authentication/api-keys.md`.

**`x-api-key` is the only header a key authenticates on.** The same value on `Authorization: Bearer` authenticates nothing here, exactly as it authenticates nothing on `/api/*` (`API-AUTH-API-KEYS-008`). One credential, one header, product-wide: a leaked `Authorization` header must not mean something different depending on the path.

### Row-level scoping applies to a key

A key-authenticated caller carries its owner's id, so the Z-3 `user_access` read predicate resolves and filters what it reads; an admin-owned key bypasses it through the normal `isUnrestricted` path.

### Requirements and refusals

`MCP_ENABLED=true` **requires `app.auth`**: an app without it can authenticate nobody. Boot refuses, naming `app.auth`.

Two retired settings refuse the boot rather than being ignored, because silently ignoring a _credential_ setting is the worst available outcome — the operator believes MCP is reachable by the secret they issued, their CI keeps presenting it, and the failure surfaces remotely and asynchronously:

| Setting                           | Behaviour                                                                        |
| --------------------------------- | -------------------------------------------------------------------------------- |
| `MCP_TOKEN_{ADMIN,MEMBER,VIEWER}` | **Refused at boot** — retired by DEC-095, with the migration path in the message |
| `MCP_AUTH_STRATEGY=token`         | **Refused at boot** — names a mechanism that no longer exists                    |
| `MCP_AUTH_STRATEGY=oauth2`        | Accepted as a deprecated no-op — it asks for what it now always gets             |

`MCP_AUTH_STRATEGY` is kept only as that migration guard; it selects nothing.

### Configuration Example

```ts
// app.ts — MCP requires app.auth; API keys are the headless credential
export default {
  name: 'crm',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    apiKeys: true,
  },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'email' }] }],
}
```

```bash
# .env — no token vars, no strategy selector
MCP_ENABLED=true
```

The caller presents its key on `x-api-key`, never on `Authorization`.

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                                                  | Status |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-AUTH-TOK-001 | A request to `/mcp` carrying no credential header returns HTTP 401                                                         | ✅     |
| APP-AI-MCP-AUTH-TOK-002 | A well-formed key that was never issued returns 401, where the genuine key on the same endpoint returns 200                | ✅     |
| APP-AI-MCP-AUTH-TOK-003 | A key's `tools/list` surface is its owner's: an admin's key sees the delete tool, a member's key does not                  | ✅     |
| APP-AI-MCP-AUTH-TOK-004 | A member-owned key is refused an admin-only `tools/call` (the row survives) that an admin-owned key completes              | ✅     |
| APP-AI-MCP-AUTH-TOK-005 | Z-3 row-level enforcement applies to a key-authenticated caller: a member sees only their `user_access` rows, an admin all | ✅     |
| APP-AI-MCP-AUTH-TOK-006 | The same key on `Authorization: Bearer` authenticates nothing, while on `x-api-key` it authenticates                       | ✅     |
| APP-AI-MCP-AUTH-TOK-007 | Revoking the key rejects the identical MCP request that succeeded a moment earlier                                         | ✅     |
| APP-AI-MCP-AUTH-TOK-008 | Banning the owner refuses their key at `/mcp`; unbanning restores the same key                                             | ✅     |
| APP-AI-MCP-AUTH-TOK-009 | A retired `MCP_TOKEN_*`, or `MCP_AUTH_STRATEGY=token`, refuses the boot rather than being silently ignored                 | ✅     |
| APP-AI-MCP-AUTH-TOK-010 | `MCP_ENABLED=true` without `app.auth` refuses the boot, naming `app.auth`                                                  | ✅     |

### E2E Spec File

- `specs/ai/mcp/server-auth-tokens.spec.ts`

### Implementation References

- **Env Schema**: `src/domain/models/process-env/mcp.ts` (`validateMcpEnv`)
- **Auth gate**: `src/presentation/api/mcp/auth.ts` (`authenticateMcpRequest`)
- **API keys**: `docs/user-stories/as-developer/authentication/api-keys.md`, `src/infrastructure/auth/better-auth/plugins/api-key.ts`
- **Decision**: DEC-095 (retire the static MCP tokens); supersedes the token half of DEC-022; builds on DEC-087 and DEC-089
