# Environment Variables: Behind a Reverse Proxy

> Tell the app how many proxies sit in front of it, so it sees each visitor's real address for rate limits, network rules and country rules.

Use when the person asks: "run it behind nginx", "it's behind Cloudflare", "every visitor gets rate limited together", "only let visitors from France answer my form".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart the server.

## Config

```bash
TRUSTED_PROXY_HOPS=1                    # Caddy, Traefik, nginx or a platform router
TRUSTED_CLIENT_IP_HEADER=CF-Connecting-IP
GEOIP_DATABASE=/var/lib/geoip/GeoLite2-Country.mmdb
```

## Constraints

- `TRUSTED_PROXY_HOPS` (default `0`, 0 to 10): how many `X-Forwarded-For` entries, from the right, your own proxies wrote. The client is the entry that many from the right, and a shorter chain counts the connection's address. `X-Forwarded-Host` and `X-Forwarded-Proto` are read by the same count, and a single value is believed at any count. Bound straight to a port, leave it unset, and firewall the app's port so only the proxy reaches it.
- Behind Caddy, Traefik, nginx appending `X-Forwarded-For`, or a platform router (Scalingo, Fly): `1`, header unset (or `X-Real-IP` on Scalingo, `Fly-Client-IP` on Fly).
- Cloudflare straight to the app: `1`; in front of your own proxy: `2`, with `CF-Connecting-IP` when your proxy passes it through. nginx setting only `X-Real-IP`: `1` with `X-Real-IP`.
- Never set more hops than proxies you run: callers could pick their own rate-limit bucket.
- `TRUSTED_CLIENT_IP_HEADER`: the one header your proxy writes the client's address into. Read only with `TRUSTED_PROXY_HOPS` set, then in place of the `X-Forwarded-For` chain. Refused at start: set without hops, or naming `X-Forwarded-For`, `Forwarded` or an `X-Sovrium-` header.
- `GEOIP_DATABASE`: a country database in the MaxMind format (GeoLite2 Country, GeoIP2 Country), read at start and again when the file changes. A form's `access.countries` reads the visitor's country from it, by the address `TRUSTED_PROXY_HOPS` decides. Unset or unreadable, every form with a country rule answers every visitor as an unknown form, and the server prints a warning naming the variable and those forms.

## Constraints on how the address is read

- Unset on a proxied deployment, all visitors share the proxy's rate-limit budget; the first forwarded request logs a warning naming `TRUSTED_PROXY_HOPS`.
- Too few entries, or an entry that is not an address (a host name, `unknown`, a zone id): the connection's address counts. Ports and brackets are dropped, and `::ffff:198.51.100.7` is the IPv4 address. `X-Real-IP`, `CF-Connecting-IP` and `Forwarded` are read only when named.
- The named header missing, holding a list or not an address: served on the connection's address, with one warning; a platform health check may cause it once. With hops set and no header named, `X-Real-IP` or `CF-Connecting-IP` beside a short chain logs a warning naming the value to set.
- Forwarded host and scheme are read by the same count, from the right. A single value, as nginx, Caddy, Traefik and Cloudflare send, is believed at any count. A list of two or more entries shorter than the count is ignored: set the count to the proxies that append to these headers, or set `BASE_URL`. Without `BASE_URL` they shape `$app.origin`, sharing images, sitemap and `llms.txt` links. A forwarded scheme other than `http`/`https`, or a forwarded host that is not a host name, is ignored. A `Host` that is not a host name answers `400`; a request with none is served against the listening address.

## Prove it live

Two visitors on different networks no longer share a rate limit, and the server log shows no warning naming `TRUSTED_PROXY_HOPS` after the first forwarded request.
