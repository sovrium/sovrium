# Email Templates

> The subject and body of every authentication email, and the one template whose presence turns a sign-in flow on.

Use when the person asks: "change the wording of the verification email", "customise the password reset email", "make the invitation email sound like us".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }, { type: magicLink }]
  emailTemplates:
    verification:
      { subject: Verify your email for $appName, text: 'Hi $name, confirm your email: $url' }
    resetPassword:
      subject: Reset your password
      text: 'Reset your password: $url'
      html: '<p>Click <a href="$url">here</a> to reset your password.</p>'
    magicLink: { subject: Your sign-in link, text: 'Sign in to MyApp: $url' }
```

Every template is optional: the defaults work and speak in the app's `displayName`, else its `name`. `subject` is required. `text` alone is the safest body: it renders in every client and never trips a spam filter on markup. Add `html` to give the client a choice. The `$` references are on **Email Template Variables**.

## The nine templates

- `verification`: an address needs verifying after sign-up. `welcome`: verification completes.
- `resetPassword`: a password reset is requested. `magicLink`: a magic-link sign-in is requested.
- `emailOtp`: a one-time code is issued. Defining it turns on sign-in by emailed code; there is no strategy entry for it. Every other template only rewords a flow you already turned on.
- `choosePassword`: a sign-up on a claimed domain (`auth.domains`) completes; it links to choosing the first password of an account that has none (one hour, single use).
- `twoFactorBackupCodes`: backup codes are delivered at enrolment.
- `accountDeletion`: an immediate account deletion is asked; it carries the link that confirms it (24 hours, single use). Nothing is mailed after the erasure.
- `invitation`: an administrator invites to the app, or an owner to a customer organisation.

## Constraints

- All these emails need SMTP. Without it the app logs a warning at start and sends nothing.
- While `auth.immediateAccountDeletion` is on, a custom `accountDeletion` must supply `text` or `html`, and carry `$url` in each part it supplies. `sovrium validate` and the server's start refuse it otherwise, naming the part.
- Up to 0.29.1, `accountDeletion` was a notice sent after the deletion, so an old custom template has no `$url` and the deletion can never be confirmed. Rewrite it as a confirmation request with `$url`, or delete it to send the default.
- The default invitation, password reset, verification and magic-link emails use the reader's language: the account's chosen language when the app declares it, else `languages.default`, else English. Rename their sentences under the `sovrium.email.*` keys of **Languages**. A template you write is sent as written in every language.
- A change of email address sends two built-in emails, never `verification`: a confirmation to the current address, then a verification to the new one. Reword them under `sovrium.email.changeEmail.*` in `languages.translations`.

## Prove it live

Ask for a password reset: the mail arrives with your `resetPassword` subject and the link in place of `$url`.

## Configuration

<!-- sovrium:options AuthEmailTemplatesSchema depth=1 -->

<!-- sovrium:options AuthEmailTemplateSchema -->
