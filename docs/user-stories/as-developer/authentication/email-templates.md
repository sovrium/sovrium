# Email Templates

> **Feature Area**: Authentication - Email Templates
> **Schema**: `src/domain/models/app/auth/email-templates.ts`

---

## Overview

Sovrium allows developers to customize authentication email templates for various flows including welcome emails, verification, password reset, magic links, OTP codes, two-factor backup codes, and the link confirming an immediate account deletion. Each template supports variable substitution (`$name`, `$url`, `$email`, `$appName`, etc.) to personalize content.

The default emails speak for the app, not for the engine: their subjects and greetings use the app's `name` (`Reset your acme-ops password`, `Verify your acme-ops email address`, `Welcome to acme-ops!`), and a custom template reaches the same name through `$appName`. When `SMTP_FROM_NAME` is not set, every email is sent under the app's name as its From display name; `SMTP_FROM_NAME`, when set, still wins.

Sign-up and the account update both strip tags from a user's name, but a name can still reach the store by other paths — an import, admin tooling. So the default emails escape every value they did not write themselves — the user's name, an inviter's or an organisation's name, the links — whatever the store holds, before placing it in the HTML part: a stored name such as `<b>Zoé</b>` is shown as those characters, never as markup. The plain-text part carries the stored name unchanged.

---

## US-AUTH-EMAIL-TEMPLATES: Custom Email Templates

**As a** developer,
**I want to** customize authentication email templates,
**so that** emails match my brand and include relevant information.

### Configuration

```yaml
auth:
  emailTemplates:
    welcome:
      subject: 'Welcome to $appName'
      html: '<h1>Welcome, $name!</h1><p>Your account has been created.</p>'
    verification:
      subject: 'Verify your email'
      html: '<p>Click <a href="$url">here</a> to verify your email address.</p>'
    resetPassword:
      subject: 'Reset your password'
      html: '<p>Click <a href="$url">here</a> to reset your password.</p>'
    magicLink:
      subject: 'Your login link'
      html: '<p>Click <a href="$url">here</a> to sign in instantly.</p>'
    emailOtp:
      subject: 'Your verification code'
      html: '<p>Your one-time code is: <strong>$otp</strong></p>'
    twoFactorBackupCodes:
      subject: 'Your backup codes'
      html: '<p>Save these backup codes in a safe place: $codes</p>'
    accountDeletion:
      subject: 'Confirm your account deletion'
      html: '<p>To delete the account $email for good, <a href="$url">confirm here</a>.</p>'
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                         | Status |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTH-EMAIL-001                 | Welcome email template can be customized with subject and html                                                                                                                                                                    | ✅     |
| APP-AUTH-EMAIL-002                 | Verification email template supports $url variable                                                                                                                                                                                | ✅     |
| APP-AUTH-EMAIL-003                 | Password reset template supports $url variable                                                                                                                                                                                    | ✅     |
| APP-AUTH-EMAIL-004                 | Magic link template supports $url variable                                                                                                                                                                                        | ✅     |
| APP-AUTH-EMAIL-005                 | Email OTP template supports $otp variable                                                                                                                                                                                         | ✅     |
| APP-AUTH-EMAIL-006                 | Two-factor backup codes template supports $codes variable                                                                                                                                                                         | ✅     |
| APP-AUTH-EMAIL-007                 | Account deletion template carries the confirmation link and supports $email and $url                                                                                                                                              | ✅     |
| APP-AUTH-EMAIL-008                 | All email template types can be configured in schema                                                                                                                                                                              | ✅     |
| APP-AUTH-EMAIL-009                 | A password-reset email escapes whatever the stored name contains: a stored name holding HTML arrives escaped                                                                                                                      | ✅     |
| APP-AUTH-EMAIL-010                 | The password-reset email subject is `Reset your <app> password` and, with `SMTP_FROM_NAME` unset, its From display name is the app name                                                                                           | ✅     |
| APP-AUTH-EMAIL-011                 | A custom template may use `$appName`, which is substituted with the app name                                                                                                                                                      | ✅     |
| APP-AUTH-EMAIL-012                 | While immediate deletion is on, `sovrium validate` refuses a custom `accountDeletion` template that carries no `$url`, naming the template, `$url` and `immediateAccountDeletion: false`                                          | ✅     |
| APP-AUTH-EMAIL-013                 | The server refuses to start when one part of a custom `accountDeletion` template carries `$url` and the other does not, naming the part; a part that is not supplied is not required                                              | ✅     |
| APP-AUTH-EMAIL-014                 | The server refuses to start on a custom `accountDeletion` template with a subject and no body, since the mail would carry no link                                                                                                 | ✅     |
| APP-AUTH-EMAIL-015                 | With `immediateAccountDeletion: false`, a custom `accountDeletion` template without `$url` validates and the app starts, since that email is never sent                                                                           | ✅     |
| APP-AUTH-EMAIL-016                 | On a French-first app, the default password reset email is written in French and declares `lang="fr"`, and an account whose stored language is English receives it in English                                                     | ✅     |
| APP-AUTH-EMAIL-LANGUAGE-REGRESSION | A default email is written in its reader language                                                                                                                                                                                 | [ ]    |
| APP-AUTH-EMAIL-017                 | Each default magic-link and reset link carries its token once and an encoded callback path (`callbackURL=%2Fespace`), and a magic link lands on its page with no token in the address                                             | ✅     |
| APP-AUTH-EMAIL-018                 | The default magic-link mail states the lifetime the link really has, 15 minutes on every app                                                                                                                                      | ✅     |
| APP-AUTH-EMAIL-019                 | A mail to an account without a name greets without one: the default magic-link mail opens with « Hi, », and a custom template's `$name` reads as nothing, so « Bonjour $name, » becomes « Bonjour, », never the English « there » | ✅     |

**The default auth mails say what is true.** A magic-link or reset link carries its token once, beside an encoded callback, so a magic link lands on its page with no token left in the address bar (`-017`). The magic-link mail states the link's real lifetime, 15 minutes by default (`-018`). And `$name` reads as nothing for an account without a name, which every account a magic link creates is, whatever the app's language (`-019`).

**A custom `accountDeletion` template must carry the confirmation link.** It is the email that asks a user to confirm an immediate account deletion, and `$url` is the only way to confirm it. While `auth.immediateAccountDeletion` is on — the default — every body the template supplies (`text`, `html`) must contain `$url`, and it must supply at least one; otherwise `sovrium validate` and the server's start refuse the config, naming the template, the part and the variable. With `immediateAccountDeletion: false` the email is never sent and the template is not checked.

### Implementation References

- **Schema**: `src/domain/models/app/auth/email-templates.ts`
- **Decision**: DEC-250 (the `$url` guard on `accountDeletion`)

---

## Coverage Summary

| User Story              | Title                  | Spec Count                   | Status   |
| ----------------------- | ---------------------- | ---------------------------- | -------- |
| US-AUTH-EMAIL-TEMPLATES | Custom Email Templates | 15 @spec + 3 @regression     | Complete |
| **Total**               |                        | **15 @spec + 3 @regression** |          |
