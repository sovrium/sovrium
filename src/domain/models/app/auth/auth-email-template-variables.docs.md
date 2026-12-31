# Email Template Variables

> The `$` references an authentication email's subject and body may carry, and what each becomes.

Use when the person asks: "put the person's name in the email", "show who invited them", "where does the link go in the email?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  emailTemplates:
    invitation:
      subject: '$inviterName invited you to MyApp'
      text: |
        Hi $name,
        $inviterName invited you to join.
        Set your password: $url
```

Subjects and bodies replace these references:

- `$url`: the action link (verify, reset, magic link, accept).
- `$name`: the recipient's name; `Hi $name,` reads `Hi,` when empty.
- `$email`: the recipient's address.
- `$otp`: the one-time sign-in code, in `emailOtp`.
- `$codes`: the recovery codes, in `twoFactorBackupCodes`.
- `$organizationName`: the organisation's name, in an invitation.
- `$inviterName`: the name of the person who sent an invitation. In an invitation to an organisation, the organisation's name when she has no name or her name holds her address.
- `$appName`: the app's `displayName`, else its `name`.

## Constraints

- A listed variable with no value for this email becomes empty.
- A reference outside the list stays as written. `$code` mails the characters `$code` instead of the sign-in code: use `$otp`. Any spelling other than `$codes` mails no recovery codes.

## Prove it live

Invite `lea@atelier-marceau.example`: the mail's subject names you, and its last line holds the acceptance link.
