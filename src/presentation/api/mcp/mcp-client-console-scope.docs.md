# The Console Scope over OAuth

> Have an OAuth client list the operator console's read-only tools (people, sign-ins, activity and settings) by asking for the `console` scope.

Use when the person asks: "Claude can't see the console tools", "let Claude read who signed in", "my admin assistant doesn't list the audit log", "Claude can't find the admin tools".

## Operation

No operation ships for this yet: configure the client to ask for the `console` scope when it authorises, as below.

## Config

The scope the client's authorisation request carries:

```json
{ "scope": "openid offline_access console" }
```

## Constraints

- Over OAuth, a client is not offered the console's tools (`{app}_admin_*`, `{app}_auth_*`, `{app}_system_*` and `{app}_config_*`), even for an administrator, whose client may still call one by name.
- To have them listed, the client asks for the `console` scope, or the administrator connects with an API key, which lists them without a scope.
- Any client may ask for it, a client registered earlier included, without registering again.
- A metadata document may list it among its scopes: the client is accepted, and listing it grants nothing until an authorisation asks for it.
- A client that asks for no scope never gets it, and a refresh never adds it: connect again asking for it.
- The consent screen says what it lists, and tells an account that is not an administrator that it adds nothing.
- The scope lists tools; it grants nothing your account could not already read.
- With `auth.passkeys.requireForAdmin` on, the admin tools answer only a token authorised from a passkey session.

## Prove it live

Connect once without the scope and once with it, as an administrator: only the second `tools/list` holds `{app}_admin_audit_log_list`.
