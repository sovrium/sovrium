# Account and API Key Safeguards

> What the server does on its own to protect accounts: sessions revoked on a reset, owners told of new keys, SSO domains held, and API keys kept away from account management.

Use when the person asks: "someone may know my password, sign everyone out", "turn off API keys on this server", "only our company domain should use SSO", "how long does an API key last?".

## Operation

No operation ships for this: set the variable below in a `.env` beside the config, or in the host's environment, then restart.

## Config

```bash
SOVRIUM_API_KEYS=off   # ignore every API key on this instance
```

## Constraints

- A password reset signs out every session and revokes the account's API keys.
- Turning on two-step verification revokes every other session and the API keys.
- Adding an API key or a passkey emails the owner.
- An address on a domain an `sso[].domains` entry owns cannot sign up with a password or move there by an email change.
- A first SSO sign-in never joins an account whose address was never verified.
- Only administrators change groups and the organisation; anyone else gets `404`. A non-administrator joins the organisation as a member, never its owner.
- An API key lasts one year unless created with a shorter `expiresIn`.
- A key can read its own session (`GET /api/auth/get-session`) and revoke itself (`POST /api/auth/api-key/delete`); every other `/api/auth/` route answers it `404`. See **API Keys**.
- `SOVRIUM_API_KEYS=off` ignores every API key on the instance, whatever `auth.apiKeys` says, and the key endpoints answer `404`. Existing keys are kept for when you turn it back `on`.

## Prove it live

With `SOVRIUM_API_KEYS=off`, a request carrying a valid `x-api-key` gets the answer of a caller with no credential.
