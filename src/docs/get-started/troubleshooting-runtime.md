# Troubleshooting: Auth, Email & MCP

> Warnings once Sovrium runs: signing keys and credentials it cannot read, and email or AI disabled while the config needs them.

Use when the person asks: "everyone got signed out after a deploy", "users say they never got the reset email", "the AI fields don't fill in", "my integrations ask to reconnect".

These are warnings: the app looks healthy while something does not work. The MCP refusals, which stop the start, are in **Troubleshooting: MCP Refusals**.

## Operation

No operation ships for this yet: the person's AI sets the missing environment variables, here for email:

```bash
SMTP_HOST=smtp.example.com
SMTP_PORT=587          # default
SMTP_USER=apikey
SMTP_PASS=<secret>
```

## Auth: "JWT signing keys could not be read"

```text
⚠ 2 JWT signing keys could not be read with the current auth secret and were
  regenerated — previously issued tokens are no longer valid
⚠ 5 stored connection tokens encrypted with a different key — affected users
  must reconnect
```

- The encryption key changed since the last start. Unless `AUTH_SECRET` is set, the signing secret comes from that key, so both changed.
- `✓ Encryption key: generated at /var/lib/sovrium/encryption-key` on a restart means the data directory did not survive (a container with no volume, a platform that rebuilds the filesystem on each deploy), so every boot makes a new key. Set `SOVRIUM_ENCRYPTION_KEY` to a fixed value and it stops.
- Sovrium regenerates the signing keys, so only tokens already issued stop working. Connection tokens are left untouched: those users reconnect their integration themselves.
- To remove `SOVRIUM_ENCRYPTION_KEY` from a working deployment, run `sovrium secret adopt` first: it writes the key in use to the data directory. Without it the next start generates a new key, with the warnings above.

## Email: `Email sending disabled — SMTP not configured`

- `⚠ Email sending disabled — SMTP not configured (set SMTP_HOST to enable)`. The app boots, and a magic-link request still returns 200, but the email is dropped; only the user sees the failure. See **Environment Variables** and **Send transactional email from Sovrium**. Test email verification and password reset against a real SMTP host before you ship.
- It prints only when the app needs email: a `magicLink` strategy; email OTP, mounted by an `auth.emailTemplates.emailOtp` template; `emailAndPassword` with `requireEmailVerification: true`; an `email` automation action.
- A bare `emailAndPassword` app is not warned. Passwords work without email, and Sovrium hides the recovery link instead of offering a reset it cannot send.
- In development, the unsent message is written to the terminal, after `[email] Email not sent — SMTP not configured (set SMTP_HOST to enable); the message follows`, with `To:`, `Subject:` and one `Link:` row per link.
- In production there is one line, with no body and no link, because a reset link in a shared log would let anyone reading it take over the account: `Email sending disabled (SMTP not configured) — skipped sending to "admin@example.com" with subject "Reset your password"`.

## AI: `AI disabled — AI_PROVIDER not set`

- `⚠ AI disabled — AI_PROVIDER not set (agents are inert, ai-* fields fall back to their baseline)`. The config uses AI (an `ai-*` field, an agent, an `ai` automation action or an AI component): agents do not run, and `ai-*` fields show their baseline value. Set `AI_PROVIDER` to restore both. See **AI Providers**.
- `ECO_AI_PROVIDER_PRECEDENCE=local-only` with an unreachable Ollama stops the start of an app that uses AI. An app with no AI on the same host still starts.
- `Unexpected failure — Sovrium changed nothing.` marks a crash with no specific message; a rejected config never shows it. Run `sovrium report --last-error`: it prints the address of an issue with the failure filled in, for the person to read and submit.

## Prove it live

Restart: the startup log no longer shows the warning. For email, request a password reset and the message arrives.
