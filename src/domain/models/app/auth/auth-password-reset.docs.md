# Password Reset & Breached Passwords

> The forgot-password link and the page that sets a new password, and refusing passwords exposed in breaches.

Use when the person asks: "add a forgot password link", "where do people reset their password?", "refuse leaked passwords".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword, rejectBreachedPasswords: true }]
pages:
  - name: forgot
    path: /forgot
    components: [{ type: form, action: { type: auth, method: resetPassword } }]
  - name: new-password
    path: /new-password
    components: [{ type: form, action: { type: auth, method: setNewPassword } }]
```

Reset ships with the strategy. A request emails a single-use link from the `resetPassword` template. The link opens your page holding the `setNewPassword` form, or `/reset-password/new` (the `auth-password-reset-new` block) when you have none. After saving, the form goes to its `onSuccess.navigate`, or shows "Your password is set. Use it to sign in." with a link to your `auth.loginPage`.

## Constraints on the reset link

- Every email sign-in form draws a "Forgot your password?" link to your page holding the `resetPassword` form. It appears only when a page holds such a form and outgoing mail is configured.
- Opened without outgoing mail, that page says "This app cannot send emails yet, so no link was sent. The person who runs it can set a new password.", in place of your `onSuccess` words. An administrator sets one with `POST /api/auth/admin/set-user-password` (**User Management**).

## Constraints on breached passwords

- Name the list in the environment: `SOVRIUM_BREACHED_PASSWORDS_FILE`, a Pwned Passwords file (`SHA-1:count` lines, sorted by hash) searched on this machine, or `SOVRIUM_BREACHED_PASSWORDS_RANGE_URL`, a range service such as `https://api.pwnedpasswords.com/range/` that receives only the first five characters of the password's SHA-1.
- With neither variable set, the server refuses to start, naming both. With both, the file wins.
- The range URL must be `https`, or `http` to this machine. A request has a three-second limit.
- A breached password answers `400` with `PASSWORD_BREACHED` and "This password has appeared in a data breach. Choose another one."
- If the list cannot be read or the service fails, the password is refused with `PASSWORD_CHECK_UNAVAILABLE` and "We could not check this password right now. Try again in a moment." An outage never turns the check off.
- Checked: sign-up, password change, reset by link or code, accepted invitation, admin account creation and reset, the `auth/createUser` automation step with a `password`, and `sovrium seed` (which exits 1 naming `SOVRIUM_SEED_PASSWORD`).
- Not checked: sign-in, `sovrium admin reset-password`, and passwords the engine generates. `sovrium admin create` only warns.
- A breached `AUTH_ADMIN_PASSWORD` is warned about at every start, never refused.

## Prove it live

Signing up with `password123` answers `400 PASSWORD_BREACHED`; the sign-in form now shows "Forgot your password?".
