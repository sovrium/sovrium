# Two-Factor Authentication

> Time-based one-time passwords on top of the credential strategy: the issuer name, backup codes, and the two values not to change.

Use when the person asks: "add two-factor authentication", "use Google Authenticator for login", "give people recovery codes".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  twoFactor: # or `twoFactor: true` for all defaults
    issuer: MyApp # default: the app's displayName, else its name title-cased
    digits: 6 # 6 or 8
    period: 30 # seconds
    backupCodes: true
  emailTemplates:
    twoFactorBackupCodes:
      { subject: Your MyApp recovery codes, text: 'Keep these recovery codes safe: $codes' }
pages:
  - name: security
    path: /settings/security
    components:
      - type: form
        action:
          {
            type: auth,
            method: regenerateBackupCodes,
            submitLabel: Regenerate codes,
            onSuccess: { navigate: /settings/security },
          }
```

Users add a second factor with an authenticator app and enter a rotating code after their password. With `backupCodes: true` they get single-use recovery codes when they enrol: the way back in when the phone is lost. The `regenerateBackupCodes` form replaces the whole set: it asks for the password, shows the new codes once and mails them; the old codes stop working. Making it compulsory and texted codes are on **Required Two-Step Verification**; the sign-in pages on **Two-Step Sign-in Pages**.

## Constraints

- Without an `emailAndPassword` strategy, validation fails at start.
- `digits` other than 6 or 8 fails validation.
- Keep `digits` and `period` at their defaults. Most authenticator apps expect them, and an odd `period` reads to users as "the code is always wrong".
- The codes go into `$codes` only. Any other spelling is mailed as written, and the user gets no codes.
- `regenerateBackupCodes` is refused on an account without two-step verification.
- When two-step verification becomes active, every other session of the account ends and every API key it owns is revoked. The session that turned it on stays signed in.

## Prove it live

After enrolment, `GET /api/auth/get-session` shows `user.twoFactorEnabled: true`, and the next password sign-in asks for a code.

## Configuration

<!-- sovrium:options TwoFactorConfigSchema -->
