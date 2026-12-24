# Rate Limits

> Every instance limits requests per caller on every sensitive route and answers `429 Too Many Requests`, with `Retry-After`, past the limit. Who counts as one caller, and the variables that tune it.

Use when the person asks: "my whole office gets 'too many requests'", "the import script is being slowed down", "why do I get error 429?", "raise the limit for our team".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart. Their defaults and accepted values: **Environment Variables: Rate Limits and Export Sizes**.

## Config

```bash
API_IP_RATE_LIMIT=6000   # requests per minute from one address, e.g. an office behind one IP
RATE_LIMIT_WRITES=300    # record writes per minute per caller
```

## Tune them

- `RATE_LIMIT_WINDOW_SECONDS`: the 60-second window of every limit, together.
- `API_IP_RATE_LIMIT`: the per-address ceiling, 1200 requests per window by default.
- `RATE_LIMIT_WRITES`: the record-write budget, 120 by default.
- `RATE_LIMIT_READS`: a signed-in person's record reads, 600 by default.
- Each takes a whole number above zero; anything else stops the start, naming the variable. The other caps, and the one-second admin window, are fixed.

## Who counts as one caller

- **Record routes** (`/api/tables*`) count an API key by key, a signed-in person by user, and a visitor by address. People behind one proxy each keep their own budget.
- **Every other route** counts by address.
- An IPv6 client counts by its /64, and an IPv4-mapped address as its IPv4 address.
- Behind a reverse proxy, the address counted depends on `TRUSTED_PROXY_HOPS`: **Rate Limits Behind a Reverse Proxy**.

## The per-address ceiling

One budget for every API route, the MCP endpoint, and page, `.md` and `/_admin` requests carrying a credential: 1200 requests per 60 seconds per address, counted before any session lookup, even for signed-in callers. On the MCP endpoint, requests carrying a valid OAuth token are counted against their person's MCP budget instead.

Raise it when many people reach the app from one address: twenty people behind one office IP share 1200 requests a minute, and a grid page alone makes a few dozen. Allow about 150 per person working at the same time from that address. What it counts: **Rate Limits on Records and Pages**.

## Constraints

- Each endpoint counts separately, in a sliding window.
- The limits live in memory and reset when the server restarts. For stricter caps, add a limiter at your reverse proxy.
- Sign-in, sign-up, codes and OAuth: **Rate Limits on Sign-In and Codes**.

## Prove it live

Past the limit, a request answers `429` with a `Retry-After` header giving the seconds to wait.
