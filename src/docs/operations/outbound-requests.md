# Outbound Requests

> What the server may reach for your config: private addresses refused, an allow list, an egress proxy, and switches that narrow what automations do.

Requests the server sends for your configuration (automation HTTP and webhook steps, outgoing webhooks, token exchanges, a config fetched from a URL) never reach a private address. Allow one internal host, or restrict everything to a list:

```bash
SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS=erp.internal:8443   # this host may be private
SOVRIUM_EGRESS_ALLOW_HOSTS=api.stripe.com,*.partner.example
```

## Private addresses are refused

Before each request and each redirect, Sovrium resolves the host and refuses a loopback, private or link-local address, cloud metadata endpoints included. It then connects to the address it checked, so the name cannot change in between. `localhost` and every `*.localhost` name are refused too.

On a server that shares a network with internal services, restrict outbound traffic at the firewall as well.

:::details Addresses and requests the rule covers

- Addresses are compared by value: `[::ffff:127.0.0.1]` is refused like `127.0.0.1`. An IPv6 address that carries an IPv4 address (mapped, compatible, translated, 6to4, NAT64, Teredo, ISATAP) is judged by that IPv4 address.
- Also refused: `fec0::/10`, `100::/64`, the IETF protocol block outside its global assignments, `2001:db8::/32`, `3fff::/20`, `64:ff9b:1::/48` and `5f00::/16`.
- Three requests are judged by the name as written, not its address: redirects followed while fetching a config, template or bundle; a file an import downloads; and the WebSocket connections of a browser automation step.

:::

## Allow a private host

`SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lists hosts that may resolve to a private or loopback address, while every other request keeps the rule. Entries are exact host names (any case) or IP addresses, each with an optional `:port`. Each redirect is still judged by its own host.

`SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` lifts the rule for every host. Prefer the list.

:::details When an allowed host is still refused

- Link-local and cloud metadata addresses (`169.254.0.0/16`, `fe80::/10`, `100.100.100.200`, `fd00:ec2::254`) and `64:ff9b:1::/48` stay refused. Listing one by value stops the start; a listed name that resolves to one is refused at request time.
- An entry with a wildcard, a leading dot, a range or an impossible port stops the start, naming the entry.
- An appointment question's busy-times calendar reaches a private address only through this list. `SOVRIUM_ALLOW_PRIVATE_OUTBOUND` does not apply to it.
- An OAuth client's metadata document, at the address any visitor can name as a `client_id`, reaches a private address only through this list too.

:::

## Restrict every request to a list

`SOVRIUM_EGRESS_ALLOW_HOSTS` lists the only hosts outbound requests may reach. An entry is an exact host or IP, or `*.` plus a domain of at least two labels (`*.partner.example`), which allows its subdomains but not the domain itself. A listed host is reached on any port, and every redirect is checked against the list. Unset, nothing is restricted.

The list never overrides the private-address rule: a listed host that resolves privately also needs `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`.

:::details What the list covers, and what stops the start

- It covers the http, webhook, file-source, calendar-import and connection actions, appointment busy-times calendars, outgoing table webhooks, token requests, link previews, remote media, the PDF renderer's remote assets, GIF search, the SMS sender, and the MCP servers in `MCP_CLIENT_SERVERS`.
- Endpoints you set yourself (the AI provider, mail server, storage endpoint) are outside both lists. The MCP servers are inside, because agents send them app data.
- An entry wider than one host or domain (`*`, `*.com`, a range, a scheme, a path, a port), or a value of separators only, stops the start.

:::

## Leave through a proxy

`SOVRIUM_EGRESS_PROXY` sends outbound requests through one `http://` or `https://` proxy, so a partner can allow one fixed address:

```bash
SOVRIUM_EGRESS_PROXY=http://user:password@proxy.internal:3128
```

It wins over `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY` for these requests and is never bypassed: if it is down, the request fails. Hosts on `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` are reached directly.

:::details Name resolution through the proxy

- A host that resolves to a private address is refused before reaching the proxy. A name the server cannot resolve is handed to the proxy as written, so the proxy must refuse private ranges itself.
- An MCP server whose name the server cannot resolve is reported unavailable and sent nothing.
- A value with a path, a query or another scheme (`socks5://`) stops the start. The password is never printed.

:::

## Requests to the app itself

An automation request to the exact origin of `BASE_URL` (scheme, host and port) stays inside the server. It passes every check an outside request does, with no session.

What it starts or writes counts as one level deeper in the run's chain, under the limit of four automation writes a `record` step has; past it, the request is refused with `409` and the step fails without retry. Another name for the same app goes out over the network.

:::details Logs and audit for automation requests

- A refused outbound request is logged once as a warning naming the reason, host, automation, run and step, never the path or query.
- It has no client address. Rate limits count it under its automation, and the audit trail shows `automation` as the transport with the automation and run.

:::

## Narrow what automations do

`SOVRIUM_AUTOMATION_DISABLED_ACTIONS` lists action kinds this instance never runs, whatever an app declares: a `type` turns off all its operators (`code`), a `type.operator` one of them (`http.post`).

```bash
SOVRIUM_AUTOMATION_DISABLED_ACTIONS=code,http.post
```

An app that uses a listed action anywhere, or an agent whose `tools.actions` names one, stops at start, naming where. A script that calls one through `context.actions` fails its step. An unknown entry stops the start.

Two further limits always hold: an OAuth connection sends a PKCE challenge (`S256`) unless it declares `pkce: none`, and a `code` step sees only the environment variables the config declares.

## Related reading

- **Security Hardening**: headers, CSRF and the other platform defences.
- **Rate Limits**: every limit, and how callers are counted.
- **Environment Variables**: every variable Sovrium reads.
