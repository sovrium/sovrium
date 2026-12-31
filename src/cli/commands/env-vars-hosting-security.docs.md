# Environment Variables: Instance Security Switches

> Turn off whole capabilities for an instance, put every form behind sign-in, check new passwords against a breach list, and send security events to your collector.

Use when the person asks: "no anonymous forms on this server", "refuse leaked passwords", "turn off API keys", "send security events to our SIEM".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart the server.

## Config

```bash
SOVRIUM_FORMS_AUDIENCE=signed-in
SOVRIUM_BREACHED_PASSWORDS_FILE=/var/lib/sovrium/pwned-passwords.txt
SOVRIUM_AUTOMATION_DISABLED_ACTIONS=code,http.post
SOVRIUM_SECURITY_EVENTS_SYSLOG=tls://siem.internal:6514
```

## Constraints

Each refuses to start on an unknown value, naming the variable. See [Security hardening](/en/docs/security-hardening).

- `SOVRIUM_FORMS_AUDIENCE` (default `everyone`): `signed-in` refuses every form everyone may answer (no `access`, or `access.require: all`) at start, on a watched reload, and by `sovrium validate` when the variable is set there. The message names each form, and an `embed.enabled` form with that second reason. Pages are not covered. Any other value but `everyone` refuses to start.
- `SOVRIUM_FORM_FILE_UPLOADS` (default `on`): `off` takes no file on any form; an app whose form asks for one refuses to start.
- `SOVRIUM_AUTOMATION_DISABLED_ACTIONS`: action kinds the instance does not run (`code`, `http.post`); an app whose steps or agents name one refuses to start, and a script's call to one is refused.
- `SOVRIUM_API_KEYS` (default `on`): `off` ignores every API key and answers the key endpoints `404`; the keys are kept.
- `SOVRIUM_SECURITY_EVENTS_SYSLOG`: `udp://`, `tcp://` or `tls://host:port`, a host name or an address; security events go there as RFC 5424 `authpriv` messages.
- `SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT`: an OTLP/HTTP logs URL, used as written, receiving security events only. `SOVRIUM_SECURITY_EVENTS_OTLP_HEADERS`: `name=value` pairs sent to it; a secret, never logged.

## Constraints on the breach list

- With `rejectBreachedPasswords: true`, set one of two variables; with both, the file wins. See [Email and Password](/en/docs/auth-email-password).
- `SOVRIUM_BREACHED_PASSWORDS_FILE`: a breach list in the Pwned Passwords format (`SHA-1:count` lines ordered by hash), read on this machine, never loaded whole.
- `SOVRIUM_BREACHED_PASSWORDS_RANGE_URL`: a range service for the same check (`https`, or plain `http` to this machine); it receives only the first five characters of a password's SHA-1.
- Refused at start: neither variable set with `rejectBreachedPasswords: true` (names both); a file that is missing, unreadable or not ordered by hash (names its variable).

## Constraints on Sovrium Cloud sign-in

- Sovrium Cloud sets `SOVRIUM_PLATFORM_SSO_ISSUER`, `SOVRIUM_PLATFORM_SSO_CLIENT_ID`, `SOVRIUM_PLATFORM_SSO_CLIENT_SECRET` and `SOVRIUM_PLATFORM_SSO_ADMIN_SUBJECT`, so the owner opens the console with their Cloud account. Setting only some refuses to boot. See **User Management**.

## Prove it live

With `SOVRIUM_FORMS_AUDIENCE=signed-in`, `sovrium validate` on an app holding a public form fails and names that form.
