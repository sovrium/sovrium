# Environment Variables: Email

> Send the app's emails from your own mail server over SMTP, or through Brevo, Resend or Amazon SES, under the sender name you choose.

Use when the person asks: "send email from my own server", "password reset emails never arrive", "use Brevo to send emails", "change the sender name".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart the server.

## Config

```bash
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=crm@example.com
SMTP_PASS=<password>
SMTP_FROM=crm@example.com
SMTP_FROM_NAME=Riverside Studio
```

## Constraints on SMTP

- `SMTP_HOST` (default unset, disabled): the SMTP server hostname. With no host, sends are logged, never delivered.
- `SMTP_PORT` (default `587`). `SMTP_USER` and `SMTP_PASS`: the authentication username and password.
- `SMTP_SECURE` (default `false`): TLS from the first byte; port 465 enables it regardless. Without it the connection must upgrade with STARTTLS unless the SMTP host is local.
- No STARTTLS on a remote server fails the send rather than sending the password in clear. `SMTP_ALLOW_PLAINTEXT=1` (or `true`) allows it, for a relay on a network you control; any other value refuses to start. A server on `localhost` needs no upgrade.
- `SMTP_FROM` (default `noreply@sovrium.com`) and `SMTP_FROM_NAME` (default the app's `displayName`, else `name`) apply to every transport; emails carry no vendor branding. Sender names lose quotes, backslashes, angle brackets and control characters. An automation's `email` step and operator emails use the app's `name`.

## Constraints on an HTTP provider

- `EMAIL_PROVIDER` (default `smtp`): `smtp`, `brevo`, `resend` or `ses`; any other value refuses to start. A provider key alone never switches transport: only `EMAIL_PROVIDER` does.
- `brevo` needs `BREVO_API_KEY`; `resend` needs `RESEND_API_KEY`; `ses` needs `EMAIL_SES_REGION`, `EMAIL_SES_ACCESS_KEY_ID` and `EMAIL_SES_SECRET_ACCESS_KEY`.
- `EMAIL_API_URL` (default the provider's own address): the base address of the HTTP transport, for a regional endpoint or a relay; ignored for `smtp`.
- A selected transport with missing credentials refuses to start, naming the variable. A provider refusal fails the email step with its name and HTTP status.

## Constraints when nothing is delivered

- The whole logged message reaches the terminal only on a strictly local server (loopback origin and bind, no `TRUSTED_PROXY_HOPS`, `NODE_ENV` not `production`); elsewhere one line names the recipient, subject and the variable to set. `SOVRIUM_ALLOW_INSECURE` does not change this.
- The banner warns when the app relies on email (magic link, email codes, required verification, an `email` action, an agent with `email.send`), and on a public origin.
- Who receives operator emails is on **Env Vars: Operator Emails**.

## Prove it live

Request a password reset from the sign-in page: the email arrives from `SMTP_FROM` under `SMTP_FROM_NAME`, and the server log names no `SMTP_HOST` warning.
