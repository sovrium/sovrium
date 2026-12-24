# Rate Limits Behind a Reverse Proxy

> Tell the server how many proxies stand in front of it, so each visitor is counted by their own address instead of sharing the proxy's.

Use when the person asks: "everyone shares one limit since we put Caddy in front", "we're behind Cloudflare", "the logs show the proxy's IP for every visitor", "rate limits hit all users at once".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart. Every proxy variable: **Environment Variables: Behind a Reverse Proxy**.

## Config

```bash
TRUSTED_PROXY_HOPS=1                        # one proxy in front, and no higher
TRUSTED_CLIENT_IP_HEADER=CF-Connecting-IP   # only for a proxy that sends one client-address header
BASE_URL=https://crm.example.com
```

## Constraints

- With `TRUSTED_PROXY_HOPS`, count the proxies that append to `X-Forwarded-For`. The client address is the entry that many from the right. If the chain is shorter, the connection's address counts.
- With the default `0`, forwarded headers are ignored and everyone shares the proxy's address. A higher count than the real number of proxies lets a client forge its address.
- `X-Forwarded-Host` and `X-Forwarded-Proto` are read by the same count. Most proxies set them to one value instead of appending, and a single value is believed whatever the count.
- A list of two or more entries shorter than the count is ignored. Without `BASE_URL`, printed links then use the `Host` header over `http`, and browser sign-ins and signed-in writes can be refused `403` when the `Host` the proxy passes is not the public name. Raise the count to the number of proxies that append to these headers, or set `BASE_URL`.
- Behind two proxies that both append to `X-Forwarded-Host`, a count of `1` reads the inner proxy's entry. Set the count to `2`, or set `BASE_URL`.
- Set `BASE_URL` as well, so links never depend on forwarded headers.
- `TRUSTED_CLIENT_IP_HEADER` names a proxy's single client-address header (`CF-Connecting-IP`, `X-Real-IP`, `Fly-Client-IP`), which then replaces the chain. It needs `TRUSTED_PROXY_HOPS` set, or the start stops.
- Send every request through that proxy, since the header is read on each one.
- Without it, `X-Real-IP`, `CF-Connecting-IP` and `Forwarded` are never read, and a malformed or short chain falls back to the connection's address.

## Prove it live

Two visitors behind the proxy each reach their own limit: one hitting `429` leaves the other's requests answered.
