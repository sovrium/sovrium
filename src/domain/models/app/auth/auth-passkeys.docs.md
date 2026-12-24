# Passkeys

> Sign in with a key held by the device, the password manager or a security key, with no password to type, phish or reuse.

Use when the person asks: "log in with Face ID or a fingerprint", "add passkeys", "admins must use a security key".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  passkeys: { requireForAdmin: true } # or `passkeys: true`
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

## Constraints on `requireForAdmin`

- An admin-tier account reaches the admin plane only from a session opened with a passkey. Its password session can still register one, but everything behind the admin plane answers `404` until it signs in again with that passkey. Accounts below the admin tier are unaffected.
- The admin plane includes changing a role (`PATCH /api/auth/admin/users/:id`), inviting someone, and the member and invitation lists under `/api/account/lists`. It also includes managing the organisation and its groups: creating, renaming or deleting a group, changing who is in it, and reading the organisation's members and invitations. The groups themselves stay readable, but listing the members of a group the admin is not in, or the groups another account is in, also needs the session opened with the passkey.
- The desktop app's own session opens the admin console even under `requireForAdmin`: only the app on the owner's computer can ask for it.
- The admin API refuses API keys, whichever session created them.
- On the MCP server, the admin-only tools (admin reads, internal tables, the tool-call log, config reads) are offered only to an OAuth access token authorised from a passkey session, for as long as that session lives. Any other credential is refused, naming the tool and the passkey requirement; the app's table, action and automation tools still work.
- To give an AI client the admin tools, sign in with your passkey, then authorise the client through OAuth.

## Prove it live

With `requireForAdmin: true`, an admin signed in by password gets `404` from `/api/auth/admin/list-users`; signed in with the passkey, she gets the list.

## Configuration

<!-- sovrium:options PasskeysConfigSchema -->
