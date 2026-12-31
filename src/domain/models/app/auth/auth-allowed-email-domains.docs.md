# Allowed Email Domains

> Keep every account of the app to the email domains you list, whatever `allowSignUp` says, administrators included.

Use when the person asks: "only our company addresses may have an account", "block outside emails", "restrict sign-in to our domains".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  allowSignUp: true
  strategies: [{ type: emailAndPassword }]
  allowedEmailDomains: [atelier-marceau.example, marceau-studio.example]
```

An address counts only once its owner proves it: a verification link, a mailed link or code, or a provider that asserts it verified. The list therefore turns on `requireEmailVerification`. Nobody is exempt.

## Constraints on what the list refuses

- No account is made for another domain, by any sign-in method. An admin's account creation or invitation to such an address answers `400`.
- No session opens for an account outside the list, made before it or not. Its password reads as wrong, its links are not sent, and an admin cannot impersonate it.
- An account whose address was never proved holds no credential until its owner proves it.
- Changing an account's email to another domain answers `400`, for the person and for an admin.
- Issued credentials stop at the next request: sessions, API keys, OAuth tokens (including refresh and introspection), realtime connections and approval links.
- An OpenID Connect or SAML provider vouching for an address outside its own `domains` makes no account.
- A bootstrap admin (`AUTH_ADMIN_EMAIL`) outside the list stops the server at start. An admin shut out is let back in by whoever edits the config.

## Constraints on the list itself

- Every claimed domain (`auth.domains`) must also be listed.
- An empty list, an entry with `@`, a wildcard, a scheme or a path, and a duplicate are refused.
- `requireEmailVerification: false` beside the list is refused, naming both keys.
- With the list, a single sign-on provider with no `domains`, or with a domain the list does not name, is refused.
- A domain with a character outside ASCII is refused; write its `xn--` form (`crème-reliure.example` is `xn--crme-reliure-ydb.example`). An address whose domain is not ASCII is outside every list.
- A public mail domain may be listed: the list restricts and grants nothing.
- Social providers that never prove an address (Atlassian, Facebook, Figma, Notion, Spotify, Zoom) are refused beside the list; an open phone sign-up beside it stops the server at start.

## Prove it live

Signing up with `lea@example.com` makes no account; `lea@atelier-marceau.example` gets a verification email first.
