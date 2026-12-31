# OAuth Clients

> Who may register an app that signs in through yours, how an AI client such as Claude connects with no registration, and the limits on what a client says about itself.

Use when the person asks: "register an app that logs in with my accounts", "why does Claude not need a client id?", "let any client register itself".

## Operation

No operation ships for this yet: register through the API below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
```

```bash
curl -X POST http://localhost:3000/api/auth/oauth2/register -H "Cookie: $SESSION" -H "Content-Type: application/json" \
  -d '{ "client_name": "Invoice Desk", "redirect_uris": ["https://desk.example.com/callback"] }'
```

## Who registers and changes a client

- An admin registers a client while signed in, with a passkey when `auth.passkeys.requireForAdmin` is on. Every other caller gets `401`, and no client is written.
- Whoever registered a client changes it, changes its secret and deletes it. An admin needs a passkey session for that too when `auth.passkeys.requireForAdmin` is on; otherwise `401`. She still reads her own list.
- With `SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION=true`, registration accepts any caller, at most 20 a minute from one address. It opens registering only.
- A client's token carries the user's own role and table permissions, as in the interface.
- When the server serves its AI tools (`MCP_ENABLED=true`, on the default `streamable-http` transport), a client such as Claude needs no registration. It names the `https` address of its metadata document as its `client_id`, and the server reads that document as the client's details. One client record serves everyone who connects it.

## Constraints on what a client says

- A name of at most 100 characters, without line breaks or text-direction characters. A name left blank counts as no name.
- At most 10 redirect URIs of at most 2048 characters each, each host at most 253 characters.
- Client, logo, policy and terms addresses of at most 2048 characters each.
- Characters are Unicode code points, so an emoji counts as one. A registration beyond a limit answers `400 invalid_client_metadata` and nothing is stored.
- A name stored before the 100-character limit is shown cut to 100 characters and "…" on the consent screen, the connected apps page and its API, and the console's list. The record is unchanged.

## Constraints on a metadata document

- The authorize request answers `400 invalid_client` when the document cannot be read, answers with a redirect, is not JSON, is larger than 5 KiB, names another `client_id` than its own address, or goes beyond the limits a registration is held to. No client is stored for it.
- A redirect URI the document does not list stops on the error page with `invalid_redirect`, before any consent screen.
- A private address is refused even with `SOVRIUM_ALLOW_PRIVATE_OUTBOUND`, unless `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lists its host and port. `SOVRIUM_EGRESS_ALLOW_HOSTS` and `SOVRIUM_EGRESS_PROXY` apply as to every outbound request.

## Prove it live

The `curl` above, signed in as an admin, answers a `client_id`; signed out it answers `401`.
