# Two-Factor Authentication

> Time-based one-time passwords on top of the credential strategy: the issuer name, backup codes, and the two values not to change.

Users add a second factor with an authenticator app and enter a rotating code after their password. It needs an `emailAndPassword` strategy.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  twoFactor: true # all defaults
```

## Issuer and code format

The object form sets the name shown in the authenticator app and the code format.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  twoFactor:
    issuer: MyApp # default: the app's displayName, else its name title-cased
    digits: 6 # 6 or 8
    period: 30 # seconds
    backupCodes: true
```

Keep `digits` and `period` at their defaults. Most authenticator apps expect them, and an odd `period` reads to users as "the code is always wrong".

:::details When `twoFactor` is refused

- Without an `emailAndPassword` strategy, validation fails at start.
- `digits` other than 6 or 8 fails validation.

:::

## Backup codes

With `backupCodes: true`, users get single-use recovery codes when they enrol. They are the way back in when the phone is lost. Word the email with the `twoFactorBackupCodes` template; the codes go into `$codes`.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  twoFactor:
    backupCodes: true
  emailTemplates:
    twoFactorBackupCodes:
      subject: Your MyApp recovery codes
      text: 'Keep these recovery codes safe: $codes'
```

A form with the `regenerateBackupCodes` action replaces the whole set. It asks for the password, shows the new codes once and mails them. The old codes stop working.

```yaml
- type: form
  action:
    type: auth
    method: regenerateBackupCodes
    submitLabel: Regenerate codes
    onSuccess: { navigate: /settings/security }
```

:::details When recovery codes do not arrive or are refused

- Any spelling other than `$codes` is mailed as written, and the user gets no codes.
- `regenerateBackupCodes` is refused on an account without two-step verification.

:::

## A texted code

With `phone: true`, a person with a confirmed number can get her second-step code by text through your SMS gateway (`SMS_GATEWAY_URL` and `SMS_ALLOWED_COUNTRY_CODES`, both required at start). She turns it on with `POST /api/auth/two-factor/enable` and `{ "password", "method": "phone" }`, and gets backup codes.

At each sign-in she asks for her code with `POST /api/auth/two-factor/send-otp` and gives it to `verify-otp`. A texted code is weaker than an authenticator: a number can be moved to another SIM.

:::details Limits of the texted code

- A code lasts five minutes. One account is texted at most once a minute and five times an hour, then `429 TOO_MANY_CODES`.
- A sign-in that was itself a texted code is never finished by another texted code. Finish it with a backup code, or sign in with the password.
- Turning on an authenticator afterwards issues new backup codes, and the earlier ones stop working.

:::

## What turning it on ends

When two-step verification becomes active, every other session of the account ends and every API key it owns is revoked. The session that turned it on stays signed in.

## Making it compulsory

`required` makes a second factor compulsory for everyone, or for the listed `roles`. `enrolPage` is the page where a person in scope sets it up.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  twoFactor:
    backupCodes: true
    required: { enrolPage: /security, roles: [admin] }
pages:
  - name: security
    path: /security
    components:
      - type: form
        action: { type: auth, method: enableTwoFactor }
```

A person in scope still signs in, but every other page redirects her to `enrolPage` until her first code is confirmed. The `enableTwoFactor` form there says why: "MyApp requires two-step verification for your account. Turn it on to continue." Rename it under `sovrium.twoFactor.requiredNotice`.

:::details What a person who must enrol can and cannot do

- Her session reads the session (`user.twoFactorEnabled` is `false`), signs out, and reaches the enrolment routes (`two-factor/enable`, `get-totp-uri`, `verify-totp`, `generate-backup-codes`) and `enrolPage`.
- Every other API request answers `404`: the records API, the admin API, the MCP endpoint, her API keys and the links in approval emails. The operator console redirects too.
- Turning two-step off while it is required answers `403` with `TWO_FACTOR_REQUIRED`.
- Scope follows her current role on each request, including sessions, API keys and OAuth tokens opened before the requirement.
- `sovrium validate` refuses an `enrolPage` that is not a declared page, an undeclared role, and an empty `roles` list.

:::

Sign-in pages, showing whether two-step is on, and lockouts are on **Two-Step Sign-in Pages**.

## Configuration

<!-- sovrium:options TwoFactorConfigSchema -->
