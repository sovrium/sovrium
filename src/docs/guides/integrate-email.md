# Send transactional email from Sovrium

> Wire Sovrium to an SMTP provider, or to the email API of Brevo, Resend or Amazon SES, so auth emails and automation email actions send for real.

Password resets, verification, magic links and automation email actions need an outbound mail path. Sovrium sends through any SMTP server by default.

## Configure SMTP

```bash
export SMTP_HOST=smtp.example.com
export SMTP_PORT=587
export SMTP_USER=<username>
export SMTP_PASS=<password>
export SMTP_FROM=no-reply@example.com
export SMTP_FROM_NAME="My App"
sovrium start app.yaml
```

`SMTP_FROM_NAME` is the sender's display name. Unset, it is your app's `name`. Port 587 upgrades to TLS with STARTTLS; port 465, or `SMTP_SECURE=true`, is TLS from the first byte.

:::details When the connection refuses to go on without TLS

On port 587, Sovrium stops if the server does not offer STARTTLS, unless the server runs on the same machine. For a private-network relay with no TLS at all, set `SMTP_ALLOW_PLAINTEXT=1`.

:::

:::details Where messages go before `SMTP_HOST` is set

Email is disabled and send attempts are logged instead.

- **On a server only you can reach** (a loopback origin, no proxy declared), the whole message goes to the terminal, so you can copy a reset link from it.
- **On any other deployment**, only the recipient and subject are logged, whatever `NODE_ENV` says.
- **The startup banner warns** when the config relies on email. See **Troubleshooting: Auth, Email & MCP**.

:::

## Send through an email API

When outbound port 587 is blocked, or you already use Brevo, Resend or Amazon SES, select its API with `EMAIL_PROVIDER`:

```bash
export EMAIL_PROVIDER=brevo
export BREVO_API_KEY=<your Brevo API key>
export SMTP_FROM=no-reply@example.com
export SMTP_FROM_NAME="My App"
sovrium start app.yaml
```

| `EMAIL_PROVIDER` | Credentials                                                                  |
| ---------------- | ---------------------------------------------------------------------------- |
| `brevo`          | `BREVO_API_KEY`                                                              |
| `resend`         | `RESEND_API_KEY`                                                             |
| `ses`            | `EMAIL_SES_REGION`, `EMAIL_SES_ACCESS_KEY_ID`, `EMAIL_SES_SECRET_ACCESS_KEY` |

`SMTP_FROM` and `SMTP_FROM_NAME` still name the sender. `EMAIL_API_URL` points the transport at a regional endpoint or a relay.

:::details When the provider setup fails

- **A key alone does not switch transport.** A `BREVO_API_KEY` set for a connection leaves mail on SMTP until `EMAIL_PROVIDER=brevo`.
- **An unknown `EMAIL_PROVIDER`, or a missing credential**, stops the server at boot and names the variable.
- **A message the provider refuses** (revoked key, unverified sender) fails the email step with the provider's name and HTTP status.

:::

## Verify

Trigger a password reset, or run an automation with an email action. The message arrives, and the startup summary shows email as enabled.

## Next

- **Auth Overview**: the flows that send verification and reset email.
- **Automation Email Actions**: sending email from a workflow.
- **Environment Variables**: every email variable, including `SMTP_SECURE` and `EMAIL_API_URL`.
