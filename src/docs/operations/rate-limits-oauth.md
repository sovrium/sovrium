# Rate Limits on OAuth Clients

> How the server limits OAuth clients that register themselves or name themselves by a metadata document before anyone signs in, and when it forgets them.

Use when the person asks: "let an AI client register itself", "connect Claude to my app", "a client gets 429 while connecting", "why did a registered client disappear?".

## Operation

No operation ships for this: set the variable below in a `.env` beside the config, or in the host's environment, then restart.

## Config

```bash
SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION=true   # let a client register before anyone signs in
```

## Constraints on registration

- `POST /api/auth/oauth2/register` is for administrators: anyone else gets `401`. Claude needs no registration while `MCP_ENABLED=true`: it identifies itself by its metadata document.
- With anonymous registration open, each server process accepts at most 60 registrations without a session per window, from every address together, beside the 20 per address; past that the answer is `429`.
- Only a registration that stores a client counts toward the 60: a request refused as malformed counts only toward its address's 20. An administrator's registrations are not counted.
- A client registered without a session that nobody connects is deleted by the daily sweep after 24 hours; if it comes back later, it registers again.

## Constraints on metadata-document clients

- A client that names itself by the https address of its metadata document is fetched before anyone signs in.
- Until someone connects it, the OAuth sign-in endpoints accept, per 60 seconds, 10 such clients per address, 10 per origin of the document address, and 60 for the whole server; past that the answer is `429`.
- A client people have connected is never held back by these limits.
- A client nobody connected within an hour is deleted by the daily sweep, and stored again from its document the next time someone uses it.
- If a connected client's document host stops answering, the client keeps working for 24 hours.

## Prove it live

With the variable unset, an anonymous `POST /api/auth/oauth2/register` answers `401`; with it set to `true`, it stores a client.
