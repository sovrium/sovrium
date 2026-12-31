# Required Two-Step Verification

> Make a second factor compulsory for everyone or for some roles, and let people receive their second-step code by text.

Use when the person asks: "admins must use two-factor", "force everyone to turn on 2FA", "send the second code by SMS".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  twoFactor:
    backupCodes: true
    phone: true # second-step code by text
    required: { enrolPage: /security, roles: [admin] } # omit roles for everyone
pages:
  - name: security
    path: /security
    components: [{ type: form, action: { type: auth, method: enableTwoFactor } }]
```

A person in scope still signs in, but every other page redirects her to `enrolPage` until her first code is confirmed. The `enableTwoFactor` form there says why: "MyApp requires two-step verification for your account. Turn it on to continue." Rename it under `sovrium.twoFactor.requiredNotice`.

## Constraints on a person who must enrol

- Her session reads the session (`user.twoFactorEnabled` is `false`), signs out, and reaches the enrolment routes (`two-factor/enable`, `get-totp-uri`, `verify-totp`, `generate-backup-codes`) and `enrolPage`.
- Every other API request answers `404`: the records API, the admin API, the MCP endpoint, her API keys and the links in approval emails. The operator console redirects too.
- Turning two-step off while it is required answers `403` with `TWO_FACTOR_REQUIRED`.
- Scope follows her current role on each request, including sessions, API keys and OAuth tokens opened before the requirement.
- `sovrium validate` refuses an `enrolPage` that is not a declared page, an undeclared role, and an empty `roles` list.

## Constraints on a texted code

- It needs a confirmed number and your SMS gateway: `SMS_GATEWAY_URL` and `SMS_ALLOWED_COUNTRY_CODES`, both required at start. She turns it on with `POST /api/auth/two-factor/enable` and `{ "password", "method": "phone" }`, and gets backup codes.
- At each sign-in she asks with `POST /api/auth/two-factor/send-otp` and gives it to `verify-otp`. A texted code is weaker than an authenticator: a number can be moved to another SIM.
- A code lasts five minutes. One account is texted at most once a minute and five times an hour, then `429 TOO_MANY_CODES`.
- A sign-in that was itself a texted code is never finished by another texted code. Finish it with a backup code, or sign in with the password.
- Turning on an authenticator afterwards issues new backup codes, and the earlier ones stop working.

## Prove it live

Sign in as an admin without two-step: every page redirects to `/security`, and `GET /api/tables` answers `404`.
