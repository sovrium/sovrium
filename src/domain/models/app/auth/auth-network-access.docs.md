# Network Access by Role

> Let some roles use the app, the API or the console only from the networks you list.

Use when the person asks: "admins can only connect from the office", "block the API outside our VPN", "restrict the console to our IP range".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  networkAccess:
    - roles: [admin] # leave out for every signed-in account
      surfaces: [console, api] # app, api, console; leave out for all three
      allow: [203.0.113.0/24, '2001:db8:42::/48']
```

`app` is pages and forms, `api` the HTTP API and MCP, `console` the operator console. From any other address, the account's session, API key or OAuth token is ignored: the request is answered as if it carried no credential, so a stolen credential reveals nothing.

## Constraints

- Every rule naming the account's role and the surface applies. The address must fall in one of their `allow` lists.
- Where the rules leave an address no surface at all, every sign-in method fails as it would for any other reason, and a warning is logged with the account and the address.
- When you stream security events, each ignored session, API key or OAuth token is one `auth.network.refused` event, with the account, the address and the surface. The credential itself is never in it.
- A realtime connection is checked when it opens. An approval email's decision link is checked for its approver, on `api`, and answers `404` from outside.
- The client address is the connecting one, or the one a declared proxy wrote: `X-Forwarded-For` up to `TRUSTED_PROXY_HOPS`, or the header `TRUSTED_CLIENT_IP_HEADER` names. Set one of them behind a proxy.
- `sovrium validate` refuses a bad address or range (host bits set, as in `203.0.113.7/24`, included), an empty list, an unknown surface and an undeclared role.
- To keep the console on one network for everyone, set `SOVRIUM_CONSOLE_ALLOWED_NETWORKS`. It applies beside these rules.
- Claude on the web, the desktop app and mobile call the MCP endpoint from Anthropic's servers. A rule on `api` refuses every call they make, although sign-in works. Add the addresses Anthropic publishes for its servers to the rule, or use Claude Code from an allowed network.
- A locked-out admin gets back in only by editing the config or the environment.

## Prove it live

From an address outside `allow`, an admin's `GET /api/admin/roles` answers as for no credential, and the security event stream shows one `auth.network.refused`.
