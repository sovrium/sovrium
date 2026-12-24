# Email Sign-in Codes

> Sign someone in with a numeric code mailed to them, turned on by its email template, and the limits on mails and codes.

Use when the person asks: "send a code by email to log in", "one-time code instead of a password", "people keep getting locked out of codes".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  emailTemplates:
    emailOtp: # its presence turns the code flow on
      subject: Your sign-in code
      text: 'Your verification code is $otp. It expires shortly.'
```

A numeric code works where opening a link would break the flow. It turns on beside your declared strategies. On an account with two-step verification, the code is only the first step: the user still enters the code from her authenticator app (**Two-Factor Authentication**).

## Constraints

- `type: emailOtp` in `strategies` is a validation error. Define the template instead.
- The code goes into `$otp` only. Any other spelling, such as `$code`, is mailed as written and the sign-in cannot finish.
- With SMTP unset, sign-in mails are never sent and the user waits for nothing. The server logs a warning at start.
- The database keeps only hashes of codes, so a copy of it signs nobody in.

## Constraints on mails and attempts

- One address gets at most five sign-in links and codes per rate-limit window (`RATE_LIMIT_WINDOW_SECONDS`, 60 seconds unless set), counted with password-reset and verification mails. The next request answers `429` and sends nothing.
- A code allows three wrong attempts. An address allows ten failed attempts across all its codes in fifteen minutes, then every code check answers `429` with `code: "TOO_MANY_CODE_ATTEMPTS"`, even with the right code, until the oldest attempt is fifteen minutes old. A right code clears the count.
- Anyone who knows an address can trigger that lock. Keep a password or a passkey for accounts that cannot wait.

## Prove it live

Ask for a code six times within a minute for one address: the sixth answers `429` and sends nothing.
