# Email & Password

> The credential strategy: the password policy, verification before sign-in, auto sign-in and changing the account's address.

Use when the person asks: "longer passwords", "people must confirm their email before logging in", "send them to the login page after sign-up", "let users change their email".

## Operation

No operation ships for this yet: edit the config below. (`set_access` and `add_page` with `signed-in` write `- type: emailAndPassword` alone when the app has no `auth`, which is a working setup.)

## Config

```yaml
auth:
  strategies:
    - type: emailAndPassword
      minPasswordLength: 12 # 8 to 128, default 8
      requireEmailVerification: true
      autoSignIn: false # default true
  emailTemplates:
    verification: { subject: Confirm your email, text: 'Hi $name, confirm your email: $url' }
```

It is the only strategy two-factor authentication can sit on. Every field that sets a password shows "At least 12 characters" under it, with your minimum, in the page language. Reset and breached passwords are on **Password Reset & Breached Passwords**.

## Constraints

- `minPasswordLength` of 7 or less fails validation, naming the floor of 8. A password longer than 128 characters is refused on every app.
- An administrator creating an account is held to the same minimum: `POST /api/auth/admin/create-user` with a shorter password answers `400`, naming it.
- With `requireEmailVerification: true`, sign-up sends a verification email and sign-in is refused until the user opens the link. Turn it on for public sign-up.
- It is on by default when the app also has an `oauth` strategy, an `auth.sso` provider or `allowedEmailDomains`: a federated sign-in joins an account by its email, so an unconfirmed password account could be taken over. Write `false` to turn it off anyway, for instance when only admins create accounts.
- Verification needs SMTP. Without it the email is never sent, nobody who signs up can sign in, and the sign-up form says: "This app cannot send emails yet, so the link that finishes creating the account was not sent. The person who runs it can help." Check SMTP on the deploy target.
- `autoSignIn` (default `true`) signs the user in right after sign-up; `false` sends them to the sign-in form. With verification required there is no session to open until the link is followed.

## Constraints on changing the address

- A signed-in user asks with `POST /api/auth/change-email` and a `newEmail`. The current address confirms first by a link, then the new address gets its own; following that second link moves the account. The wording is on **Email Templates**.
- A session older than a day answers `403` with `SESSION_NOT_FRESH`. Sign in again, then ask.
- An address on a domain an identity provider owns is refused (**Single Sign-On**).
- A blank address or one on the reserved `.invalid` domain answers `400`, for the person and for an administrator (`POST /api/auth/admin/update-user`). Creating an account there is refused the same way.

## Prove it live

Sign up with an 11-character password: `400`. With verification on, signing in before opening the link is refused.

## Configuration

<!-- sovrium:options EmailAndPasswordStrategySchema -->
