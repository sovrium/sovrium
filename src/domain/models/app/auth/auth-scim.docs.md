# SCIM Provisioning

> Let the identity provider create, update and deactivate your users and their group memberships, so joiners and leavers are handled where your organisation already manages them.

SCIM lets your identity provider create, update and deactivate users in your app. Declare a token and the endpoints appear under `/api/scim/v2/`.

```yaml
env:
  - key: SCIM_TOKEN
auth:
  strategies:
    - type: emailAndPassword
  groups:
    - name: finance
    - name: support
  scim:
    token: $env.SCIM_TOKEN # at least 32 characters
```

In the identity provider, set the base URL to `<BASE_URL>/api/scim/v2` and the authentication to a bearer token holding `SCIM_TOKEN`.

:::details When the token is refused

- A literal token in config is refused by `sovrium validate`. Read it from the environment.
- A token shorter than 32 characters stops the app from starting, naming the variable.
- A missing or wrong token answers `404`, as if SCIM were off. Requests are rate-limited per address, wrong tokens included.

:::

## Endpoints

| Method                | Path                                                               | Does                                           |
| --------------------- | ------------------------------------------------------------------ | ---------------------------------------------- |
| `GET`                 | `/api/scim/v2/Users`                                               | Lists users; supports `filter=userName eq "…"` |
| `POST`                | `/api/scim/v2/Users`                                               | Creates a user                                 |
| `GET`, `PUT`, `PATCH` | `/api/scim/v2/Users/<id>`                                          | Reads, replaces or updates a user              |
| `DELETE`              | `/api/scim/v2/Users/<id>`                                          | Deactivates a user                             |
| `GET`, `POST`         | `/api/scim/v2/Groups`                                              | Lists groups, or adopts a declared group       |
| `GET`, `PUT`, `PATCH` | `/api/scim/v2/Groups/<id>`                                         | Reads a group or changes its members           |
| `GET`                 | `/api/scim/v2/ServiceProviderConfig`, `/Schemas`, `/ResourceTypes` | Discovery                                      |

Bodies are `application/scim+json`. Errors use the SCIM error shape, with a `scimType` such as `uniqueness`.

## Deactivating a user

Setting `active: false`, or deleting the user, ends all their sessions at once and blocks every sign-in. Their records stay; erasing them is the account-deletion flow. Setting `active: true` lets them back in.

:::details When a SCIM write is refused or ignored

- Deactivating the last account that can administer the app answers `409`.
- An account an administrator banned stays banned. `active: true` from the provider does not lift it.
- An address on the reserved `.invalid` domain answers `400` with `invalidValue`. No account is made.
- An account opened here (password, social provider, sign-in link) is managed by SCIM only once its address is verified. Until then a change answers `409` with `uniqueness`.
- Creating a user whose address an account already uses answers `409`.

:::

## What SCIM changes

SCIM sets a user's name, whether they are active, and the members of a declared group. It never sets a role or rewrites an email. A new account gets `auth.defaultRole`; only an admin or an SSO `roleMapping` changes it.

Groups match `auth.groups` by name. Creating a group the config does not declare is refused with `invalidValue`.

## Linking to single sign-on

List the `auth.sso` providers your users sign in with under `scim.providers`. The first SSO sign-in links to the provisioned account with the same email instead of making a second one. The address must be on that provider's `domains`, and over OpenID Connect the provider must assert it is verified.

Every SCIM write is in the audit log, with the identity provider as the actor.

## Configuration

<!-- sovrium:options ScimConfigSchema -->
