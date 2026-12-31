# SSO Roles & Sign-up

> Take each person's role from a claim of the identity provider, decide who may sign up through it, and cap the session length.

Use when the person asks: "IT admins in Okta are admins in the app", "anyone in our directory can join", "log people out after one shift".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: OKTA_CLIENT_ID }, { key: OKTA_CLIENT_SECRET }]
auth:
  strategies: [{ type: emailAndPassword }]
  sso:
    - id: okta
      type: oidc
      label: Sign in with Okta
      domains: [acme.example]
      allowSignUp: true # inherits auth.allowSignUp, closed by default
      sessionLength: 8h
      oidc:
        {
          issuer: 'https://acme.okta.com',
          clientId: $env.OKTA_CLIENT_ID,
          clientSecret: $env.OKTA_CLIENT_SECRET,
        }
      roleMapping:
        claim: groups
        map: { it-admins: admin, staff: member } # tried in order: the first match decides
        default: viewer
```

A new SSO user gets `auth.defaultRole` unless `roleMapping` maps one claim. The mapping runs at every sign-in, so removing someone from `it-admins` demotes her at her next sign-in.

## Constraints

- A value the map does not list gets `default`. `default` can never be an admin-tier role.
- A provider's `allowSignUp` inherits `auth.allowSignUp`, which is closed by default. Closed, only existing accounts (invited, created by an admin, provisioned by SCIM) sign in through it. An SSO-only workforce app usually sets the provider's `allowSignUp: true`.
- A provider without `domains` routes and links nothing, yet while sign-up is open any account it vouches for can create one. For a provider anyone can join, set `allowSignUp: false`.
- `sessionLength` ends a session opened through the provider that long after sign-in, such as one shift. The shorter of it and `auth.sessions.absoluteTimeout` applies.
- Renaming, removing or switching off a provider ends its sessions. People on its domain who also hold a password, passkey or code follow the app's own limits; to hold them all to the provider's length, declare no other way in.

## Prove it live

Remove a person from `it-admins` at the provider: at her next sign-in, `GET /api/auth/get-session` shows her role as `member`.
