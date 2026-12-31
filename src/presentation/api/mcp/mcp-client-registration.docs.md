# Registering an OAuth Client

> When a client's sign-in stops with `invalid_client`, and how to register a client that cannot identify itself by a metadata document.

Use when the person asks: "Claude says invalid_client", "sign-in to my app fails from my AI client", "my client can't register", "register my own MCP client".

## Operation

No operation ships for this yet: register the client once with an admin session (opened with a passkey when `auth.passkeys.requireForAdmin` is on), as below, or let clients register themselves with `SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION=true`.

## Config

```bash
curl -X POST 'https://your-app.example.com/api/auth/oauth2/register' \
  --header 'Content-Type: application/json' --cookie "$SOVRIUM_SESSION" \
  --data '{"client_name": "Sovrium MCP", "redirect_uris": ["https://your-app.example.com/oauth/callback"],
    "grant_types": ["authorization_code", "refresh_token"], "token_endpoint_auth_method": "client_secret_post"}'
```

## Constraints on `invalid_client`

- Sign-in stops with `invalid_client` when the client's metadata document could not be read, answered with a redirect, is not JSON, is larger than 5 KiB, or names another address. The client's maker has to fix it.
- A redirect the document does not list stops on the error page with `invalid_redirect` instead.
- A document on a private network is refused even with `SOVRIUM_ALLOW_PRIVATE_OUTBOUND`. List its host and port in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`.
- With `SOVRIUM_EGRESS_ALLOW_HOSTS` set, the document's host must be in it (`claude.ai` for Claude).

## Constraints on self-registration

- `SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION=true` lets a client register itself, capped at 20 per minute per IP.
- Such a client shows as unverified on the consent screen.

## Prove it live

The registration answers the new client's id and secret; the client then signs in and its consent screen shows its `client_name`.
