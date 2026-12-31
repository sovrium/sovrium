# Outbound Allow List and Proxy

> Restrict every host your config reaches to a list, or send its HTTP requests through one proxy so a partner can allow one fixed address.

Use when the person asks: "only let the app call Stripe and our partner", "our partner needs a fixed IP to allow", "send everything through the company proxy", "make sure the AI agents can't reach random sites".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart. Every outbound variable: **Environment Variables: Outbound Requests**.

## Config

```bash
SOVRIUM_EGRESS_ALLOW_HOSTS=api.stripe.com,*.partner.example
SOVRIUM_EGRESS_PROXY=http://user:password@proxy.internal:3128
```

## Constraints on the allow list

- `SOVRIUM_EGRESS_ALLOW_HOSTS` lists the only hosts outbound requests and connections may reach. Unset, nothing is restricted.
- An entry is an exact host or IP, or `*.` plus a domain of at least two labels (`*.partner.example`), which allows its subdomains but not the domain itself. A listed host is reached on any port, and every redirect is checked against the list.
- The list never overrides the private-address rule: a listed host that resolves privately also needs `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` (**Outbound Requests**).
- It covers the http, webhook, file-source, calendar-import and connection actions, appointment busy-times calendars, outgoing table webhooks, token requests, link previews, remote media, the PDF renderer's remote assets, GIF search, the SMS sender, and the MCP servers in `MCP_CLIENT_SERVERS`.
- It also covers the hosts of `sftp`, `ftp`, `ssh` and `postgres` connections, judged by the name the connection declares: listing an address does not allow a name that resolves to it. Off the list, a transfer or SSH step fails as unreachable; an outside database does not stop the start, its tables answer `503` and the log says "address refused".
- Endpoints you set yourself are outside the list and the proxy: the app's own database, the AI provider, mail server, storage endpoint, log and error collectors, and the syslog server of `SOVRIUM_SECURITY_EVENTS_SYSLOG` (**Security Event Streaming**). So are the calls `sovrium import fetch` makes to the tool it reads. The MCP servers are inside, because agents send them app data.
- An entry wider than one host or domain (`*`, `*.com`, a range, a scheme, a path, a port), or a value of separators only, stops the start.

## Constraints on the proxy

- `SOVRIUM_EGRESS_PROXY` takes one `http://` or `https://` proxy. It wins over `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY` for these requests and is never bypassed: if it is down, the request fails.
- SFTP, FTP, SSH and outside database connections leave directly, not through the proxy: a partner that allows one fixed address must allow the server's own for them.
- It also carries browser automations, on a Chrome Sovrium starts. Their hosts are held by each action's `allowedHosts`, not by `SOVRIUM_EGRESS_ALLOW_HOSTS`.
- Hosts on `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` are reached directly.
- A host that resolves to a private address is refused before reaching the proxy. A name the server cannot resolve is handed to the proxy as written, so the proxy must refuse private ranges itself.
- An MCP server whose name the server cannot resolve is reported unavailable and sent nothing.
- A value with a path, a query or another scheme (`socks5://`) stops the start. The password is never printed.

## Prove it live

An automation step calling a host off the list fails, and the log has one warning naming the reason and the host; the proxy's own log shows the requests to listed hosts.
