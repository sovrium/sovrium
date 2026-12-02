# Troubleshooting: Auth, Email & MCP

> Warnings once Sovrium runs: signing keys and credentials it cannot read, email or AI disabled while the config needs them, and MCP refusing a retired variable.

Problems that show up once the server is running. The auth, email and AI ones are warnings: the app looks healthy while something does not work. The MCP ones stop the start.

## Auth: "JWT signing keys could not be read"

```text
⚠ 2 JWT signing keys could not be read with the current auth secret and were
  regenerated — previously issued tokens are no longer valid
⚠ 5 stored connection tokens encrypted with a different key — affected users
  must reconnect
```

The encryption key changed since the last start. Unless you set `AUTH_SECRET`, the signing secret comes from that key, so both changed. Look at the line above the warnings:

```text
✓ Encryption key: generated at /var/lib/sovrium/encryption-key
```

`generated at` on a restart means the data directory did not survive, so every boot makes a new key. This happens in a container with no volume, or on a platform that rebuilds the filesystem on each deploy. Set `SOVRIUM_ENCRYPTION_KEY` to a fixed value and it stops.

Sovrium regenerates the signing keys, so only tokens already issued stop working. Connection tokens are left untouched: those users reconnect their integration themselves.

:::details I want to remove `SOVRIUM_ENCRYPTION_KEY` from a working deployment

Run `sovrium secret adopt` first. It writes the key you already use to the data directory. Removing the variable without it makes the next start generate a new key, with the warnings above.

:::

## `Email sending disabled — SMTP not configured`

```text
⚠ Email sending disabled — SMTP not configured (set SMTP_HOST to enable)
```

The app boots, and a magic-link request still returns 200, but the email is dropped. Only the user sees the failure. Set `SMTP_HOST` and its companions:

```bash
SMTP_HOST=smtp.example.com
SMTP_PORT=587          # default
SMTP_USER=apikey
SMTP_PASS=<secret>
```

See **Environment Variables** for the full set and **Email Integration** for providers. Test email verification and password reset against a real SMTP host before you ship.

:::details When the warning appears

It prints only when the app needs email to work:

- a `magicLink` strategy;
- email OTP, mounted by an `auth.emailTemplates.emailOtp` template;
- `emailAndPassword` with `requireEmailVerification: true`;
- an `email` automation action.

A bare `emailAndPassword` app is not warned. Passwords work without email, and Sovrium hides the recovery link instead of offering a reset it cannot send.

:::

:::details Where an unsent email goes

In development, Sovrium writes the message to the terminal, with one `Link:` row per link:

```text
14:02:11 [email] Email not sent — SMTP not configured (set SMTP_HOST to enable); the message follows
14:02:11 [email] To: admin@example.com
14:02:11 [email] Subject: Reset your password
14:02:11 [email] Link: http://localhost:3000/reset-password?token=…
```

In production you get one line, with no body and no link, because a reset link in a shared log would let anyone reading the log take over the account:

```text
Email sending disabled (SMTP not configured) — skipped sending to "admin@example.com" with subject "Reset your password"
```

:::

## `AI disabled — AI_PROVIDER not set`

```text
⚠ AI disabled — AI_PROVIDER not set (agents are inert, ai-* fields fall back to their baseline)
```

The config uses AI (an `ai-*` field, an agent, an `ai` automation action or an AI component) and `AI_PROVIDER` is unset. Agents do not run, and `ai-*` fields show their baseline value. Set `AI_PROVIDER` to restore both. See **AI Providers**.

:::details A local-only precedence with Ollama down

`ECO_AI_PROVIDER_PRECEDENCE=local-only` with an unreachable Ollama stops the start of an app that uses AI. An app with no AI on the same host still starts.

:::

## MCP: "the MCP static tokens were removed"

```text
MCP_TOKEN_ADMIN is set, but the MCP static tokens were removed. They had no user
identity, so the row-level user_access tier never ran for a token-authenticated
caller. Issue an API key instead (app.auth.apiKeys) and present it on the
x-api-key header, then unset MCP_TOKEN_ADMIN.
```

`MCP_TOKEN_ADMIN`, `MCP_TOKEN_MEMBER` and `MCP_TOKEN_VIEWER` no longer exist, and the server refuses to start while one is set with `MCP_ENABLED=true`. Fix it in three steps.

1. Remove the retired variables:

   ```bash
   unset MCP_TOKEN_ADMIN MCP_TOKEN_MEMBER MCP_TOKEN_VIEWER MCP_AUTH_STRATEGY
   ```

2. Turn on API keys:

   ```yaml
   name: my-app
   auth:
     strategies:
       - type: emailAndPassword
     apiKeys: true
   ```

3. Sign in as the user whose role the client should have, create an API key, and send it on the **`x-api-key`** header, not `Authorization: Bearer`.

A key acts as its owner, checked on every call. Demote the user and their keys narrow with them; ban them and the keys stop working.

## MCP: "MCP_AUTH_STRATEGY=token names a strategy that no longer exists"

```text
MCP_AUTH_STRATEGY=token names a strategy that no longer exists. /mcp now
dispatches on the header a request carries: x-api-key is verified as an API key,
Authorization: Bearer as an OAuth access token. Unset MCP_AUTH_STRATEGY (oauth2
is still accepted as a deprecated no-op).
```

Unset the variable. `/mcp` accepts an API key and an OAuth token at the same time, picked from the header each request carries. `MCP_AUTH_STRATEGY=oauth2` is still accepted but does nothing, and will be removed.

## MCP: "MCP_ENABLED=true requires app.auth"

```text
MCP_ENABLED=true requires app.auth to be configured. Both MCP credentials — API
keys and OAuth access tokens — are Better Auth plugins, so without app.auth
nobody can authenticate to /mcp. Either configure app.auth or unset MCP_ENABLED.
```

Both MCP credentials come from sign-in, so an app with no `auth` block gives nobody a way in. Add an `auth` block, or leave `MCP_ENABLED` off.

The three MCP refusals apply only with `MCP_ENABLED=true`. A leftover `MCP_TOKEN_*` on an instance without `/mcp` does not stop the start.

## Still stuck?

- Run `sovrium validate <config>` to check the configuration on its own.
- `Unexpected failure — Sovrium changed nothing.` marks a crash Sovrium has no specific message for. A rejected config never shows it. Copy the detail line into your report.
- Open an issue or a discussion at `https://github.com/sovrium/sovrium`.

## Related reading

- **Troubleshooting: Startup & Config**: errors before the server is up.
- **Environment Variables**: every variable Sovrium reads.
- **Security Hardening**: secrets, rotation, and deployment posture.
- **MCP Integration**: connecting an MCP client end to end.
