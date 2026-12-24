# Environment Variables: Console Access and Insecure Mode

> Take the operator console away or limit it to your office network, and relax the transport checks when TLS ends somewhere Sovrium cannot see.

Use when the person asks: "hide the admin console in production", "only our office may open the console", "TLS is handled by my load balancer and sign-in breaks", "what does the warning about SOVRIUM_ALLOW_INSECURE mean".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart the server.

## Config

```bash
SOVRIUM_CONSOLE_ALLOWED_NETWORKS=203.0.113.0/24,2001:db8:42::/48
# SOVRIUM_ADMIN=off        # removes the console altogether
# SOVRIUM_ALLOW_INSECURE=1 # only when TLS ends before the app
```

## Constraints on the console

- `SOVRIUM_ADMIN` (default `on`): `off` makes every console path answer `404`, even when the config serves the console. It takes `on` or `off` only; `false` or `0` refuse to start.
- `SOVRIUM_CONSOLE_ALLOWED_NETWORKS`: keeps the console but limits it to listed IPv4 or IPv6 addresses and CIDR ranges. Elsewhere the console, its sign-in, `/api/admin/*` and `/api/auth/admin/*` answer `404` before any session is read.
- The client address follows `TRUSTED_PROXY_HOPS`. An invalid entry (`203.0.113.7/24` included) refuses to start. It applies beside `auth.networkAccess`.

## Constraints on insecure mode

- `SOVRIUM_ALLOW_INSECURE`: `1` or `true` (any case) relaxes secure cookies, CSRF checks and the outbound private-address guard on any bind, loopback or not, for TLS terminated where Sovrium cannot see. It is the most dangerous variable of the manual.
- Any other non-empty value, `0` and `false` included, refuses to start: remove the variable to switch it off.
- It does not let sign-in run on plain `http`: with an `auth` block, a `BASE_URL` such as `http://crm.example.com` on a host that is not loopback still refuses to start. Use the `https` address, or a loopback host.
- A `⚠` line of the startup banner names it whenever it is accepted on a public origin (`BASE_URL`, else the bind).
- A second `⚠` line names `BASE_URL` when the server binds a reachable interface (`SOVRIUM_BIND_HOST=0.0.0.0`) with `BASE_URL` unset or loopback. Set `BASE_URL` to the public origin to clear both.

## Prove it live

From an address outside the listed networks, `/admin` answers `404`; from inside, the console sign-in opens.
