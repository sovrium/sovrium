# Passkeys

> Sign in with a key held by the device, the password manager or a security key, with no password to type, phish or reuse.

Use when the person asks: "log in with Face ID or a fingerprint", "add passkeys", "sign in without a password".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  passkeys: true # or `passkeys: { requireForAdmin: true }`
pages:
  - name: account
    path: /account
    components:
      - { type: form, action: { type: auth, method: registerPasskey } }
      - { type: form, action: { type: auth, method: login, strategy: passkey } }
```

A passkey signs a user in with a fingerprint, a face or a PIN; the server stores only a public key. One account may hold a password, two-factor authentication and several passkeys (a laptop, a phone, a hardware key). A signed-in user registers one with the `registerPasskey` form and can remove old ones; each new passkey sends the account an email naming it, with what to do if it was not them. A `login` form with `strategy: passkey` draws a passkey button, with no email address first; the browser also offers a saved passkey inside the email field of every email sign-in form.

## Constraints

- A passkey works only on the host it was created on, taken from `BASE_URL`. A ceremony from any other origin is refused. Moving the app to a new domain means registering new passkeys there.
- Without `BASE_URL`, the expected origin is the address the server prints at start (`localhost` on its port when it listens on every address). `127.0.0.1` is refused.
- Registering needs a signed-in person. A request made with an API key answers `404`.
- Asking for sign-in options answers at most 30 times per client address per rate-limit window, then `429`.
- On a sign-in page an application's sign-in request opened, signing in with a passkey continues that request (**OAuth Server**).
- `requireForAdmin: true` asks every administrator for a passkey: **Passkeys for Administrators**.

## Prove it live

Signed in by password at `/account`, the person registers a passkey: the page says `Passkey added` and an email names it. Signed out, the passkey button signs her in with no address typed.

## Configuration

<!-- sovrium:options PasskeysConfigSchema -->
