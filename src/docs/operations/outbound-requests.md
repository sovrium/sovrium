# Outbound Requests

> Requests the server sends for your config never reach a private address, unless you allow one internal host by name.

Use when the person asks: "my automation can't reach our ERP on the internal network", "call a service on this machine", "why is my webhook to 192.168.1.10 refused?", "protect the server from requests to cloud metadata".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart. Every outbound variable: **Environment Variables: Outbound Requests**.

## Config

```bash
SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS=erp.internal:8443   # this host may be private
```

## The rule

Automation HTTP and webhook steps, outgoing webhooks, token exchanges and a config fetched from a URL never reach a private address. Before each request and each redirect, Sovrium resolves the host and refuses a loopback, private or link-local address, cloud metadata endpoints included. It then connects to the address it checked, so the name cannot change in between. `localhost` and every `*.localhost` name are refused too. On a server that shares a network with internal services, restrict outbound traffic at the firewall as well.

## Constraints on addresses

- Addresses are compared by value: `[::ffff:127.0.0.1]` is refused like `127.0.0.1`. An IPv6 address that carries an IPv4 address (mapped, compatible, translated, 6to4, NAT64, Teredo, ISATAP) is judged by that IPv4 address.
- Also refused: `fec0::/10`, `100::/64`, the IETF protocol block outside its global assignments, `2001:db8::/32`, `3fff::/20`, `64:ff9b:1::/48` and `5f00::/16`.
- Judged by the name as written, not its address: redirects followed while fetching a config, template or bundle; a file an import downloads; the WebSocket connections of a browser automation step.

## Constraints on allowing a private host

- `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lists hosts that may resolve to a private or loopback address; every other request keeps the rule. Entries are exact host names (any case) or IP addresses, each with an optional `:port`. Each redirect is still judged by its own host.
- `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` lifts the rule for every host. Prefer the list.
- Still refused: link-local and cloud metadata addresses (`169.254.0.0/16`, `fe80::/10`, `100.100.100.200`, `fd00:ec2::254`) and `64:ff9b:1::/48`. Listing one by value stops the start; a listed name that resolves to one is refused at request time.
- An entry with a wildcard, a leading dot, a range or an impossible port stops the start, naming the entry.
- An appointment question's busy-times calendar, and an OAuth client's metadata document (at the address any visitor can name as a `client_id`), reach a private address only through this list. `SOVRIUM_ALLOW_PRIVATE_OUTBOUND` does not apply to the calendar.
- Restricting every request to a list, and an egress proxy: **Outbound Allow List and Proxy**. Requests to the app itself and disabled actions: **Outbound Requests from Automations**.

## Prove it live

A step calling `http://192.168.1.10/` fails and the log has one warning naming the reason, host, automation, run and step; after listing the host and restarting, the same step succeeds.
