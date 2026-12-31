# Environment Variables: Outbound Requests

> Decide which addresses the app may call: reach a service on your own network, allow only listed hosts, or send every outbound call through a proxy.

Use when the person asks: "call our internal API from an automation", "only allow calls to Stripe", "all traffic must leave through our proxy", "the webhook to my local server is refused".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart the server.

## Config

```bash
SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS=erp.internal:8443,10.0.4.12
SOVRIUM_EGRESS_ALLOW_HOSTS=api.stripe.com,*.partner.example
SOVRIUM_EGRESS_PROXY=http://proxy.internal:3128
```

## Constraints

- By default, actions, webhooks, connections, link previews and other outbound requests never reach private, loopback or link-local addresses, checked for every redirect and every resolved name.
- `SOVRIUM_ALLOW_PRIVATE_OUTBOUND`: `1` or `true` lifts that rule, a URL `APP_SCHEMA` included, but not for an OAuth client's metadata document or a busy-times calendar. Any other non-empty value refuses to start. It does not permit a cleartext hop to a public host, and compares IPv6 addresses by value.
- `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`: comma-separated host names or IPs, each with an optional `:port`, reached on your network despite the rule.
- `SOVRIUM_EGRESS_ALLOW_HOSTS`: comma-separated hosts (`api.stripe.com`) or `*.domain` patterns, the only ones outbound requests and connections may reach. `*.partner.example` allows every subdomain but not the domain itself. A listed host is reached on any port and still refused if it resolves privately, unless `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lists it.
- `SOVRIUM_EGRESS_PROXY`: an `http://` or `https://` proxy every outbound request leaves through, never bypassed. It takes precedence over `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY`. Unreachable, the request fails.
- Through the proxy, names are resolved first; a name the server cannot resolve is left to the proxy's DNS, so the proxy must refuse private ranges. Hosts listed as private are reached directly. MCP servers whose names do not resolve are reported unavailable.
- Covered by the allow-list and the proxy: http, webhook, file-source, calendar-import and connection actions, table webhooks, token requests, link previews, remote media, PDF remote assets, GIF search, the SMS sender, and `MCP_CLIENT_SERVERS`. `sftp`, `ftp`, `ssh` and `postgres` connections are covered by the allow-list only: they leave directly, not through the proxy. Endpoints you set yourself (AI provider, mail server, storage, log collectors, syslog) and the calls of `sovrium import` are not.

## Constraints refused at start

Each names the entry; the proxy's password is never printed.

- In `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`: a link-local or cloud metadata address, a wildcard, a range or an impossible port.
- In `SOVRIUM_EGRESS_ALLOW_HOSTS`: an entry wider than one host or domain (`*`, `*.com`, a range, scheme, path or port), or only separators.
- In `SOVRIUM_EGRESS_PROXY`: anything but an `http` or `https` host address (`socks5://`, a path, a query).

## Prove it live

An automation step calling a host missing from `SOVRIUM_EGRESS_ALLOW_HOSTS` fails in the run history, and one calling a listed host succeeds.
