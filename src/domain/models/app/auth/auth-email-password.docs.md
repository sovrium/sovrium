# Email & Password

> The credential strategy: the password policy, verification before sign-in, and the one strategy two-factor authentication can sit on.

Users sign up with an email and a password. It is the only strategy two-factor authentication can sit on. `- type: emailAndPassword` alone is a working setup.

```yaml
auth:
  strategies:
    - type: emailAndPassword
      minPasswordLength: 12 # 8 to 128, default 8
      requireEmailVerification: true
      autoSignIn: true
```

Every field that sets a password shows "At least 12 characters" under it, with your minimum, in the page language. An administrator creating an account is held to the same minimum.

:::details When a password is refused for its length

- `minPasswordLength` of 7 or less fails validation, naming the floor of 8.
- A password longer than 128 characters is refused on every app.
- An administrator's `POST /api/auth/admin/create-user` with a shorter password answers `400`, naming the minimum.

:::

## Verification before sign-in

With `requireEmailVerification: true`, sign-up sends a verification email and sign-in is refused until the user opens the link. Turn it on for public sign-up.

```yaml
auth:
  strategies:
    - type: emailAndPassword
      requireEmailVerification: true
  emailTemplates:
    verification:
      subject: Confirm your email for MyApp
      text: 'Hi $name, confirm your email: $url'
```

It is on by default when the app also has an `oauth` strategy, an `auth.sso` provider or `allowedEmailDomains`. A federated sign-in joins an account by its email, so an unconfirmed password account could be taken over. Write `false` to turn it off anyway, for instance when only admins create accounts.

:::details When nobody can finish signing up

- Verification needs SMTP. Without it the email is never sent and nobody who signs up can sign in. Check SMTP on the deploy target.

:::

## Auto sign-in

`autoSignIn` (default `true`) signs the user in right after sign-up. Set it to `false` to send them to the sign-in form instead. With verification required there is no session to open until the link is followed.

## Password reset

Reset ships with the strategy. A request emails a single-use link from the `resetPassword` template. The link opens your page holding the `setNewPassword` form, or `/reset-password/new` (the `auth-password-reset-new` block) when you have none.

```yaml
- type: form
  action: { type: auth, method: setNewPassword }
```

After saving, the form goes to its `onSuccess.navigate`, or shows "Your password is set. Use it to sign in." with a link to your `auth.loginPage`.

Every email sign-in form draws a "Forgot your password?" link to your page holding the `resetPassword` form.

:::details When "Forgot your password?" is missing

- It appears only when a page holds a form with `action: { type: auth, method: resetPassword }` and outgoing mail is configured.

:::

## Refusing breached passwords

`rejectBreachedPasswords: true` checks every new password against a list of passwords exposed in breaches.

```yaml
auth:
  strategies:
    - type: emailAndPassword
      rejectBreachedPasswords: true
```

Name the list in the environment, one of:

- `SOVRIUM_BREACHED_PASSWORDS_FILE`: a Pwned Passwords file (`SHA-1:count` lines, sorted by hash), searched on this machine.
- `SOVRIUM_BREACHED_PASSWORDS_RANGE_URL`: a range service such as `https://api.pwnedpasswords.com/range/`. It receives only the first five characters of the password's SHA-1.

A breached password answers `400` with `PASSWORD_BREACHED` and "This password has appeared in a data breach. Choose another one."

:::details How the breach check behaves

- With neither variable set, the server refuses to start, naming both. With both, the file wins.
- The range URL must be `https`, or `http` to this machine. A request has a three-second limit.
- If the list cannot be read or the service fails, the password is refused with `PASSWORD_CHECK_UNAVAILABLE` and "We could not check this password right now. Try again in a moment." An outage never turns the check off.
- Checked: sign-up, password change, reset by link or code, accepted invitation, admin account creation and reset, the `auth/createUser` automation step with a `password`, and `sovrium seed` (which exits 1 naming `SOVRIUM_SEED_PASSWORD`).
- Not checked: sign-in, `sovrium admin reset-password`, and passwords the engine generates. `sovrium admin create` only warns.
- A breached `AUTH_ADMIN_PASSWORD` is warned about at every start, never refused.

:::

## Changing the account's email

A signed-in user moves to another address with `POST /api/auth/change-email` and a `newEmail`. The current address must confirm first: it gets a link, then the new address gets its own. Following that second link moves the account. See **Email Templates** for the wording.

:::details When an email change is refused

- A session older than a day answers `403` with `SESSION_NOT_FRESH`. Sign in again, then ask.
- An address on a domain an identity provider owns is refused (see **Single Sign-On**).
- A blank address or one on the reserved `.invalid` domain answers `400`, for the person and for an administrator (`POST /api/auth/admin/update-user`). Creating an account there is refused the same way.

:::

## Configuration

<!-- sovrium:options EmailAndPasswordStrategySchema -->
