# Per-Token Rate Limiting

> **Feature Area**: AI - MCP - Server (Rate Limit)
> **Schema**: `src/domain/models/process-env/mcp.ts` (`rateLimitPerMinute`, `rateLimitPerDay`)
> **E2E Spec**: `specs/ai/mcp/server-rate-limit.spec.ts`

## US-AI-MCP-SERVER-RATE-LIMIT: Apply per-token rate limits with descriptive 429 responses

**As a** Sovrium operator,
**I want to** enforce per-token request rate limits on the MCP route,
**so that** an AI client (or compromised token) cannot exhaust database connections, fan out to expensive automations, or spike storage costs without my consent.

### How It Works

`MCP_RATE_LIMIT_PER_MINUTE` (default 60) and `MCP_RATE_LIMIT_PER_DAY` (default 5000) cap requests to the MCP route per authenticated caller — the API key presented on `x-api-key`, or the OAuth client behind the `Authorization: Bearer` access token.

When a request would exceed either limit, the platform responds with HTTP 429 + JSON-RPC error `-32603` and standard rate-limit headers:

| Header                  | Value                                                       |
| ----------------------- | ----------------------------------------------------------- |
| `X-RateLimit-Limit`     | The applicable limit (per-minute or per-day, whichever hit) |
| `X-RateLimit-Remaining` | `0`                                                         |
| `X-RateLimit-Reset`     | Unix timestamp when the window rolls over                   |
| `Retry-After`           | Seconds until the window rolls over                         |

**Both limits are evaluated**: A token can be rate-limited by either the per-minute OR per-day cap. The first ceiling reached wins; the response indicates which.

**Validation**: Both env vars must be positive integers. `Schema.NumberFromString.pipe(Schema.int(), Schema.positive())` in `McpEnvSchema` rejects `0`, negative, and non-integer values.

### Configuration Example

```bash
# Defaults: 60 req/min, 5000 req/day
MCP_ENABLED=true

# Tighter limit for shared production deployments
MCP_RATE_LIMIT_PER_MINUTE=30
MCP_RATE_LIMIT_PER_DAY=2000

# Looser for internal dev tools
MCP_RATE_LIMIT_PER_MINUTE=300
MCP_RATE_LIMIT_PER_DAY=50000
```

### Acceptance Criteria

| Spec ID             | Criterion                                                                                                                                                                                                                                                                                     | Status |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-RATE-001 | Default `MCP_RATE_LIMIT_PER_MINUTE` resolves to `60` when unset                                                                                                                                                                                                                               | ✅     |
| APP-AI-MCP-RATE-002 | Default `MCP_RATE_LIMIT_PER_DAY` resolves to `5000` when unset                                                                                                                                                                                                                                | ✅     |
| APP-AI-MCP-RATE-003 | Exceeding `MCP_RATE_LIMIT_PER_MINUTE` returns HTTP 429 + JSON-RPC `-32603` with a `Retry-After` header                                                                                                                                                                                        | ✅     |
| APP-AI-MCP-RATE-004 | The 429 response includes `X-RateLimit-Limit`, `X-RateLimit-Remaining: 0`, and `X-RateLimit-Reset` headers                                                                                                                                                                                    | ✅     |
| APP-AI-MCP-RATE-005 | Schema decode rejects `MCP_RATE_LIMIT_PER_MINUTE=0` (must be positive) with a descriptive validation error                                                                                                                                                                                    | ✅     |
| APP-AI-MCP-RATE-006 | Schema decode rejects `MCP_RATE_LIMIT_PER_MINUTE=-5` (must be positive) with a descriptive validation error                                                                                                                                                                                   | ✅     |
| APP-AI-MCP-RATE-007 | Two people whose assistants call from one shared address each spend their own budget: the one past it is refused alone, in the JSON-RPC refusal shape, and calls carrying a valid token are never counted against the address                                                                 | ✅     |
| APP-AI-MCP-RATE-008 | Tokens this server never signed are counted against their address and refused `429` past its ceiling, as is a request with no credential, while a genuine token from the same address keeps its true answer: served when valid, the sign-in challenge once its connection has ended           | ✅     |
| APP-AI-MCP-RATE-009 | Every request carrying a token the app signed spends its account's budget, whatever it is answered: a token refused because its person signed out, a `GET` and a `DELETE` are each counted and refused `429` once the budget is spent, while another person behind the same address is served | ✅     |
| APP-AI-MCP-RATE-010 | A token the app signed that is refused after its check names no reason it did not already carry: refused for a signed-out session, it gets byte for byte the challenge of a made-up token; with its connection ended, the same challenge saying the connection has ended                      | ✅     |

### E2E Spec File

- `specs/ai/mcp/server-rate-limit.spec.ts`

### Shared addresses (APP-AI-MCP-RATE-007 to -010), DEC-1732

Hosted assistants call from their vendor's few addresses, so the per-address ceiling must not stand between the people behind one address. On the MCP endpoint, wherever it is mounted (under `/api/` included):

- A bearer token is checked before anything is counted. A token that verifies spends only its account's budget (`MCP_RATE_LIMIT_PER_*`) and is never counted against, nor refused by, `API_IP_RATE_LIMIT`.
- A token this server signed for this resource always gets its true answer: `200` when it verifies, `401` with the challenge when it has expired or its connection has ended. It is never refused for its address's count.
- A bearer token this server did not sign for this resource is refused `401` without a database read, then counted against the address. A request carrying no credential is counted before anything. For an API key, the address count comes before the lookup.
- Every rate refusal on the endpoint is `429`, `Retry-After`, and `{"jsonrpc":"2.0","id":null,"error":{"code":-32603,"message":"Rate limit exceeded"}}`; the per-account one keeps its `X-RateLimit-*` headers.
- Every request carrying a token this server signed spends its account's budget, whatever it is answered (served, or refused for a signed-out session, a ban, the allowed domains or a network rule), and whatever its method (`POST`, `GET`, `DELETE`). Once the budget is spent the next request is refused `429` before the token is checked further. Only an expired token re-sent, or one already found ended, is answered without being counted: it costs no database read (DEC-1732 A1).
- A refused genuine token is told its reason only when the reason is in the token itself (expired, not yet valid) or is what its client must act on (the connection has ended). Every other refusal after the check reads exactly like a made-up token's, or like a request with no credential.

The specs relay the assistants' calls through `X-Forwarded-For` behind `TRUSTED_PROXY_HOPS=1`, so account setup from the test runner never spends the shared address's count; no assertion depends on a clock.

### Implementation References

- **Env Schema**: `src/domain/models/process-env/mcp.ts` (`rateLimitPerMinute`, `rateLimitPerDay`)
- **Decision**: DEC-022 (MCP server availability via env vars)
