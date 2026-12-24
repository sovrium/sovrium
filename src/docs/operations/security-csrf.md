# CSRF and Local Servers

> A request carrying the session cookie that another site sent is refused, cookies are Secure, and a local server answers only its own names. When each check is on, and the startup warnings to act on.

Use when the person asks: "I get 403 when I submit a form", "do I need HTTPS?", "my proxy serves plain HTTP", "what does this startup warning mean?".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart. **Environment Variables: Console Access and Insecure Mode** lists them.

## Config

```bash
BASE_URL=https://crm.example.com   # the public address: keeps the check on
```

## The check

- A request that carries the session cookie and changes something is refused with `403` when another site sent it: `POST`, `PUT`, `PATCH`, `DELETE`, WebSocket upgrades and event-stream subscriptions. A request from a server or a script, with no `Origin` and no `Sec-Fetch-Site` header, is served.
- Webhooks and `/fn/` endpoints are checked on every method, because a `GET` starts a run. A `GET` carrying the session cookie but neither header is refused.
- The records API takes only JSON: a body not labelled `application/json` is refused with `415 Unsupported Media Type` before anything reads it.
- Behind a proxy (`TRUSTED_PROXY_HOPS` above 0), cookies are Secure and cross-site requests are refused even without `BASE_URL`. If your proxy serves plain HTTP, serve HTTPS or set `SOVRIUM_ALLOW_INSECURE=1`.
- An origin is its scheme and its host: on an instance served over https, a page on the http form of the same host is another origin. With `SOVRIUM_ALLOW_INSECURE=1` the scheme is not compared, since cookies are no longer Secure. An origin listed in `SOVRIUM_CORS_ORIGINS` is trusted exactly as written, scheme included.
- A booking's private links, the embedded chat widget and signing pages also accept the origin `BASE_URL` declares, so they keep working behind a proxy that passes its own name as `Host`.

## Constraints on when it is off

- Set `BASE_URL` to the public `https://` address on any host other people can reach: a loopback `BASE_URL` such as `http://localhost:3000` turns the check off even on a published port.
- Off, with cookies losing `Secure`, when `SOVRIUM_ALLOW_INSECURE` is `1` or `true`, or when the host is loopback (`localhost`, `127.0.0.0/8`, `::1`) and no proxy is declared. Any other value of `SOVRIUM_ALLOW_INSECURE`, `0` and `false` included, stops the start.
- With an `auth` block, `SOVRIUM_ALLOW_INSECURE` does not allow a plain-`http` `BASE_URL` on a host that is not loopback: the start stops, naming `BASE_URL`.
- The host comes from `BASE_URL`, then `SOVRIUM_BIND_HOST`, then `localhost`. A proxy binding `127.0.0.1` with an `https` `BASE_URL` keeps the check on. `0.0.0.0` and `::` are not loopback. `NODE_ENV` changes none of this.
- Bound to loopback with neither `BASE_URL` nor `TRUSTED_PROXY_HOPS`, the server answers `404` to any host name but `localhost`, `127.0.0.1`, `[::1]`, its bind address, a loopback `BASE_URL` or a `*.localhost` name. A request forwarded over `https`, or to another name, warns that an undeclared proxy stands in front: set both variables.

## Startup warnings to act on

- `SOVRIUM_ALLOW_INSECURE` on a non-loopback origin; a reachable bind with `BASE_URL` unset or loopback.
- `TRUSTED_PROXY_HOPS` in front of a loopback socket while `BASE_URL` is unset or loopback: minted links name the socket address.
- A Unix socket (`SOVRIUM_LISTEN_UNIX`) with `BASE_URL` unset or loopback: links the server mints name `http://localhost`.
- `AUTH_SECRET` shorter than 32 characters, or a value published in examples: run `sovrium secret generate auth`; replacing it signs everyone out. From 0.52.0 it is refused.
- An `https` `BASE_URL` with `TRUSTED_PROXY_HOPS` unset: every visitor shares the proxy's rate-limit address.
- Dev mode behind a public origin: unset `SOVRIUM_DEV_MODE`, which `sovrium dev` sets, so the sign-in page stops offering an account to every visitor.
- A server that is not strictly local refuses to store a connection token shaped like the test suite's placeholder. Use a real token.

## Prove it live

A `POST` with the session cookie and `Origin: https://evil.example` answers `403`; the same request from the app's own pages succeeds.
