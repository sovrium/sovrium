# Passkeys

> Sign in with a key held by the device, the password manager or a security key, with no password to type, phish or reuse.

A passkey signs a user in with a fingerprint, a face or a PIN. The server stores only a public key. Turn passkeys on beside your other strategies.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  passkeys: true
```

One account may hold a password, two-factor authentication and several passkeys (a laptop, a phone, a hardware key) and use any of them.

## Registering a passkey

A signed-in user registers one from a form with the `registerPasskey` action, usually on the account page. They can register several and remove old ones.

```yaml
- type: form
  action:
    type: auth
    method: registerPasskey
```

Each new passkey sends the account an email naming it, with what to do if it was not them: remove it and change the password.

## Signing in

A sign-in form with the `passkey` strategy draws a passkey button. The user picks a passkey for this site and is signed in, with no email address first.

```yaml
- type: form
  action:
    type: auth
    method: login
    strategy: passkey
```

With passkeys on, the browser also offers a saved passkey inside the email field of every email sign-in form.

On a sign-in page an application's sign-in request opened, signing in with a passkey continues that request (see **OAuth Server**).

:::details Why a passkey ceremony is refused

- A passkey works only on the host it was created on, taken from `BASE_URL`. A ceremony from any other origin is refused. Moving the app to a new domain means registering new passkeys there.
- Without `BASE_URL`, the expected origin is the address the server prints at start (`localhost` on its port when it listens on every address). `127.0.0.1` is refused. Set `BASE_URL` for anything else.
- Registering needs a signed-in person. A request made with an API key answers `404`.
- Asking for sign-in options answers at most 30 times per client address per rate-limit window, then `429`.

:::

## Requiring a passkey for administrators

With `requireForAdmin: true`, an admin-tier account reaches the admin plane only from a session opened with a passkey. Its password session can still register a passkey, but everything behind the admin plane answers `404` until it signs in again with that passkey.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  passkeys:
    requireForAdmin: true
```

:::details How `requireForAdmin` applies to API keys and AI clients

- Accounts below the admin tier are unaffected.
- The admin API refuses API keys, whichever session created them.
- On the MCP server, the admin-only tools (admin reads, internal tables, the tool-call log, config reads) are offered only to an OAuth access token authorised from a passkey session, for as long as that session lives.
- Calling an admin-only tool with any other credential is refused, naming the tool and the passkey requirement. The app's table, action and automation tools still work.
- To give an AI client the admin tools, sign in with your passkey, then authorise the client through OAuth.

:::

## Configuration

<!-- sovrium:options PasskeysConfigSchema -->
