# MCP Rate Limits

> The per-credential ceilings that stop an AI client in a retry loop, how a refused call reads, and which budget a request spends.

Use when the person asks: "stop Claude from hammering my app", "the assistant says too many requests", "limit how much an AI client can call per day", "everyone on Claude got blocked at once".

## Operation

No operation ships for this yet: the operator sets the environment variables below.

## Config

```bash
MCP_RATE_LIMIT_PER_MINUTE=60 # the default, per credential
MCP_RATE_LIMIT_PER_DAY=5000  # the default, per credential
```

## Constraints

- Over a limit, a request answers HTTP `429` with `Retry-After` and `X-RateLimit-Limit`, `-Remaining` and `-Reset`, and a JSON-RPC `-32603` error in the body. The daily ceiling stops a model in a retry loop from running all night.
- A request carrying a valid OAuth token is counted only against its person's budget, never against its address, so everyone whose assistant calls from the same hosted service keeps working when one of them runs past their own limit.
- Every request presenting such a token spends that budget, served or refused. Once it is spent, the next one is refused before the token is checked further.
- A request with no credential, an API key, or a token this app did not issue is counted against the instance's per-address limit, `API_IP_RATE_LIMIT`, shared with the HTTP API. Past it, the same `429`, `Retry-After` and JSON-RPC error.
- A request over `API_BODY_LIMIT_BYTES` (1 MB by default), or listing thousands of objects keyed by high whole numbers alone, answers `413` with a JSON-RPC `-32600` error, before its token is checked: send it in parts.
- A token this app issued is never refused for its address: once it has expired or its connection has ended, it gets `401` and the client signs in again.

## Prove it live

With `MCP_RATE_LIMIT_PER_MINUTE=2`, send `tools/list` three times within a minute with one key: the third answers `429` with a `Retry-After` header.
