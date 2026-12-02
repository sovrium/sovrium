# Email Templates

> The subject and body of every authentication email, and the one template whose mere presence turns a sign-in flow on.

`emailTemplates` replaces the wording of your authentication emails. Every template is optional: the defaults work and speak in your app's `displayName`, else its `name`.

```yaml
auth:
  strategies:
    - type: emailAndPassword
    - type: magicLink
  emailTemplates:
    verification:
      subject: Verify your email for $appName
      text: 'Hi $name, confirm your email: $url'
    resetPassword:
      subject: Reset your password
      text: 'Reset your password: $url'
      html: '<p>Click <a href="$url">here</a> to reset your password.</p>'
    magicLink:
      subject: Your sign-in link
      text: 'Sign in to MyApp: $url'
```

`subject` is required. `text` alone is the safest body: it renders in every client and never trips a spam filter on markup. Add `html` to give the client a choice.

All these emails need SMTP. Without it the app logs a warning at start and sends nothing.

## The nine templates

| Template               | Sent when                                                |
| ---------------------- | -------------------------------------------------------- |
| `verification`         | An address needs verifying after sign-up                 |
| `resetPassword`        | A password reset is requested                            |
| `choosePassword`       | A sign-up on a claimed domain (`auth.domains`) completes |
| `magicLink`            | A magic-link sign-in is requested                        |
| `emailOtp`             | A one-time code is issued                                |
| `twoFactorBackupCodes` | Backup codes are delivered at enrolment                  |
| `welcome`              | Verification completes                                   |
| `accountDeletion`      | An immediate account deletion is asked                   |
| `invitation`           | An admin issues an invitation                            |

Defining `emailOtp` turns on sign-in by emailed code; there is no strategy entry for it. Every other template only rewords a flow you already turned on.

`choosePassword` links to choosing the first password of an account that has none (one hour, single use). `accountDeletion` carries the link that confirms an immediate deletion (24 hours, single use). Nothing is mailed after the erasure.

:::details When `accountDeletion` is refused or has no link

- While `auth.immediateAccountDeletion` is on, a custom `accountDeletion` must supply `text` or `html`, and carry `$url` in each part it supplies. `sovrium validate` and the server's start refuse it otherwise, naming the part.
- Up to 0.29.1, `accountDeletion` was a notice sent after the deletion, so an old custom template has no `$url` and the deletion can never be confirmed. Rewrite it as a confirmation request with `$url`, or delete it to send the default.

:::

## Variables

Subjects and bodies replace `$variable` references.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  emailTemplates:
    invitation:
      subject: '$inviterName invited you to MyApp'
      text: |
        Hi $name,
        $inviterName invited you to join.
        Set your password: $url
```

| Variable            | Carries                                                  |
| ------------------- | -------------------------------------------------------- |
| `$url`              | The action link: verify, reset, magic link, accept       |
| `$name`             | The recipient's name; `Hi $name,` reads `Hi,` when empty |
| `$email`            | The recipient's address                                  |
| `$otp`              | The one-time sign-in code, in `emailOtp`                 |
| `$codes`            | The recovery codes, in `twoFactorBackupCodes`            |
| `$organizationName` | The organisation's name, in an invitation                |
| `$inviterName`      | The name of the admin who sent an invitation             |
| `$appName`          | The app's `displayName`, else its `name`                 |

A listed variable with no value for this email becomes empty.

:::details When a variable shows up as written

- A reference outside the list stays as written. `$code` mails the characters `$code` instead of the sign-in code: use `$otp`.

:::

## Languages and built-in emails

The default invitation, password reset, verification and magic-link emails use the reader's language: the account's chosen language when the app declares it, else `languages.default`, else English. Rename their sentences under the `sovrium.email.*` keys of **Languages**. A template you write is sent as written in every language.

A change of email address sends two built-in emails, never `verification`: a confirmation to the current address, then a verification to the new one. Reword them under `sovrium.email.changeEmail.*` in `languages.translations`.

## Configuration

<!-- sovrium:options AuthEmailTemplatesSchema depth=1 -->

<!-- sovrium:options AuthEmailTemplateSchema -->
