# Organization API Keys

> The `organization-api-keys` component: the API keys that work in a customer organisation, where its people make their own and its owner revokes any.

Use when the person asks: "let my customers create their own API keys", "a page where a customer connects another tool", "which keys can read this customer's data?", "how does an owner stop somebody's key?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  apiKeys: true
  organizations: { creation: staff } # {} is enough
pages:
  - name: api-keys
    path: /api-keys
    access: { require: ['organization:member'], redirectTo: /login } # owners too
    components: [{ type: organization-api-keys }]
```

The component has no option of its own. It takes `props` (such as `className`), `classes` and `visibility`, as every component does.

## What each reader sees

- **An owner**: every key that works in the organisation, who holds it, what it may do, and when it was made and last used.
- **A member**: her own keys of this organisation. Those of her other organisations are listed once she works there.
- **A visitor, a guest, or somebody who works in no organisation**: nothing is drawn.
- **A program that opens the page with an API key**: nothing is drawn, whoever holds the key.

## What she does

- **Create a key**: a name, and "Everything you can do" (the default) or "Read only". The key is shown once, to copy. Closed, the page shows it no more.
- **Revoke**: after a question. Whatever uses the key stops at once, and it cannot be brought back. A member revokes her own, an owner any.

## Constraints

- Refused: the component in an app without `auth.organizations`, or without `auth.apiKeys`. Add `organizations: {}` and `apiKeys: true` under `auth`.
- A key works in one organisation, the one she works in when she makes it, and does no more there than she may.
- A key made on the page works for one year, then answers `401`. Make another before that day.
- What a key may do cannot be changed. Make another, then revoke the first.
- The form makes a key that works on the API and over MCP. For one that works through one of them only, or on some records, send a `scope`: see **API Key Scope** and **API Key Limits**. The list says what such a key may do.
- Somebody who leaves, or is removed, loses her keys there. Joining again does not bring them back.
- Its words follow the page's language, in English and French. Rename them in `languages.translations` under `sovrium.organizations.apiKeys`, such as `sovrium.organizations.apiKeys.title`.

## Prove it live

Signed in as a member, open `/api-keys` and create a read-only key. Send it with `GET /api/tables/<table>/records`: it lists the records of that organisation alone. Revoke it on the page: the same request answers `401`.

## Related use cases

- **API Key of an Organization**: the same from the API, and what an administrator's key reads.
- **API Keys**: turn keys on, and how a program sends one.
- **Organization People**: the page where an owner invites and removes people.
