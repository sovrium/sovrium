# SCIM Provisioning

> Let the identity provider create, update and deactivate your users and their group memberships, so joiners and leavers are handled where your organisation manages them.

Use when the person asks: "create users automatically from Okta", "remove leavers from the app when IT disables them", "sync our groups from Entra ID".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: SCIM_TOKEN }]
auth:
  strategies: [{ type: emailAndPassword }]
  groups: [{ name: finance }, { name: support }]
  scim:
    token: $env.SCIM_TOKEN # at least 32 characters
```

In the identity provider, set the base URL to `<BASE_URL>/api/scim/v2` and the authentication to a bearer token holding `SCIM_TOKEN`. The endpoints, under `/api/scim/v2`: `Users` (`GET` lists, with `filter=userName eq "…"`; `POST` creates), `Users/<id>` (`GET`, `PUT`, `PATCH`; `DELETE` deactivates), `Groups` (`GET` lists, `POST` adopts a declared group), `Groups/<id>` (`GET`, or `PUT`/`PATCH` its members), and discovery at `ServiceProviderConfig`, `/Schemas`, `/ResourceTypes`. Bodies are `application/scim+json`; errors use the SCIM error shape, with a `scimType` such as `uniqueness`.

## Constraints

- A literal token in config is refused by `sovrium validate`. Read it from the environment.
- A token shorter than 32 characters stops the app from starting, naming the variable.
- A missing or wrong token answers `404`, as if SCIM were off. Requests are rate-limited per address, wrong tokens included.
- A list filter compares a value of at most 256 characters; a longer one answers `400`.
- SCIM sets a user's name, whether she is active, and the members of a declared group. It never sets a role or rewrites an email. A new account gets `auth.defaultRole`; only an admin or an SSO `roleMapping` changes it.
- Groups match `auth.groups` by name. Creating a group the config does not declare is refused with `invalidValue`.
- List the `auth.sso` providers your users sign in with under `scim.providers`: the first SSO sign-in links to the provisioned account with the same email instead of making a second one. The address must be on that provider's `domains`, and over OpenID Connect the provider must assert it is verified.
- Every SCIM write is in the audit log, with the identity provider as the actor.

## Constraints on deactivating

- Setting `active: false`, or deleting the user, ends all her sessions at once and blocks every sign-in. Her records stay; erasing them is the account-deletion flow. `active: true` lets her back in.
- Deactivating the last account that can administer the app answers `409`.
- An account an administrator banned stays banned. `active: true` from the provider does not lift it.
- An address on the reserved `.invalid` domain answers `400` with `invalidValue`. No account is made.
- An account opened here (password, social provider, sign-in link) is managed by SCIM only once its address is verified. Until then a change answers `409` with `uniqueness`.
- Creating a user whose address an account already uses answers `409`.

## Prove it live

`GET /api/scim/v2/Users` with a wrong bearer token answers `404`; with `SCIM_TOKEN` it answers the user list in `application/scim+json`.

## Configuration

<!-- sovrium:options ScimConfigSchema -->
