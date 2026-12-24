# Upgrade to 0.46: server settings and data changes

> The server variables a Sovrium app may need from 0.46 on, and the memberships, API keys, agents, steps, webhooks and connections 0.46 changes.

Use when the person asks: "since 0.46 my mail relay refuses to send", "my API keys stopped working after a password reset", "my agent now asks before writing records", "sovrium dev refuses my database".

## Operation

No operation ships for this yet: set the server variables below where they apply, and edit the config where the list says.

```bash
SMTP_ALLOW_PLAINTEXT=1 API_BODY_LIMIT_BYTES=5242880 TRUSTED_PROXY_HOPS=1 sovrium start app.yaml
```

## Upgrading from 0.45 to 0.46: server settings you may need

- `SMTP_ALLOW_PLAINTEXT=1` for a mail relay that does not offer STARTTLS.
- `API_BODY_LIMIT_BYTES` for JSON bodies over 1 MB.
- `BASE_URL` or `TRUSTED_PROXY_HOPS` for a local server behind a proxy.
- `SOVRIUM_CORS_ORIGINS` for a front-end on another origin that sends the session cookie.
- `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` for an integration on your own network reached by name.
- `AI_CHAT_RATE_LIMIT=0` and `AI_CHAT_MAX_MESSAGE_LENGTH=0` to lift the chat caps on a hosted model.

## Upgrading from 0.45 to 0.46: other changes to act on

- Each account keeps its oldest membership; duplicates are deleted at first boot.
- A password reset revokes the account's API keys, and a new key expires after a year. Re-mint the keys your jobs use.
- An agent asks before it writes records in a chat. Declare `approval: { mode: none }` to keep the old behaviour.
- A `code` step sees only the variables the config declares in `env`.
- A webhook with no `auth` takes 120 calls a minute per address. Declare `rateLimit` for more.
- A connection an `http` or `webhook/send` step names must declare `baseUrl`, and a SCIM token needs 32 characters.
- `sovrium dev` on `DATABASE_URL` needs `--external-database` and `SOVRIUM_DEV_PASSWORD`.

## Prove it live

After the restart, an email step's run in the run history shows the message sent, and a re-minted API key answers `200` on `GET /api/tables`.
