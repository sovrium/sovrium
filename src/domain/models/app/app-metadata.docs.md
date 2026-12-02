# App Metadata

> The `name`, `displayName`, `version`, `description` and `badge` root properties: naming rules, the name people read, Semantic Versioning, and a pointer to the badge's own article.

Five root properties give your app its identity. Only `name` is required.

```yaml
name: '@acme/crm'
displayName: Acme CRM # optional: the name people read
version: 2.1.0
description: 'A CRM workspace for managing contacts, deals, and tasks.'
badge: false # optional: removes the "Built with Sovrium" badge
```

Changes to `name`, `version` and `description` are kept in an append-only history that survives a redeploy.

## `name`

The identifier, following npm package naming: lowercase and URL-safe, at most 214 characters, scope included (`@acme/dashboard`). It may not start with a dot or an underscore.

## `displayName`

The name people read, with capitals, spaces, accents and apostrophes: `Café Dupont` for `cafe-dupont`.

```yaml
name: acme-crm
displayName: Acme CRM
```

It is printed in the operator console, the sign-in card, the default home page and `$app.label`. Account emails, e-signature emails, approval requests and notifications are sent under it. An automation's own `email` step and the operator emails use `name`, and `$app.name` prints `name`.

One line of at most 100 characters, with no leading or trailing space. Without it, those places print `name`, and `$app.label` prints it in title case (`acme-crm` reads `Acme Crm`).

## `version`

A Semantic Versioning 2.0.0 string, such as `1.0.0`, `2.0.0-beta.1` or `1.0.0+build.42`. It labels the version history.

When it is left out, the startup banner shows `v1.0.0`, for display only: the config API and the JSON Schema leave it absent.

:::details When `version` is refused

A component with a leading zero, such as `01.0.0`, is refused rather than normalised. Write `1.0.0`.

:::

## `description`

One line, shown in the operator console, in metadata and on the startup banner under the app's name.

```yaml
description: 'Full-featured e-commerce platform with cart, checkout and payment processing'
```

:::details When `description` is refused

A line break is refused, not stripped. Keep it on one line.

:::

## `badge`

`badge` controls the "Built with Sovrium" link on every page: `badge: false` removes it, and `badge: { placement: footer }` moves it into a footer line. See **Built with Sovrium Badge**.
