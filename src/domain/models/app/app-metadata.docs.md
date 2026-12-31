# App Metadata

> The `name`, `displayName`, `version`, `description` and `badge` root properties: naming rules, the name people read, Semantic Versioning, and a pointer to the badge's own article.

Use when the person asks: "rename my app", "show Café Dupont with the accent", "set the app's version", "change the line under the app's name", "remove the Built with Sovrium badge".

## Operation

No operation ships for this yet: edit the config below. Only `name` is required.

## Config

```yaml
name: acme-crm
displayName: Acme CRM # optional: the name people read
version: 2.1.0
description: 'A CRM workspace for managing contacts, deals, and tasks.'
badge: false # optional: removes the "Built with Sovrium" badge
```

## Constraints on `name` and `displayName`

- `name` follows npm package naming: lowercase and URL-safe, at most 214 characters, scope included (`@acme/dashboard`). It may not start with a dot or an underscore.
- `displayName` is the name people read, with capitals, spaces, accents and apostrophes: `Café Dupont` for `cafe-dupont`. One line of at most 100 characters, with no leading or trailing space.
- `displayName` is printed in the operator console, the sign-in card, the default home page and `$app.label`. Account emails, e-signature emails, approval requests and notifications are sent under it.
- An automation's own `email` step and the operator emails use `name`, and `$app.name` prints `name`.
- Without `displayName`, those places print `name`, and `$app.label` prints it in title case (`acme-crm` reads `Acme Crm`).

## Constraints on the other keys

- `version` is a Semantic Versioning 2.0.0 string, such as `1.0.0`, `2.0.0-beta.1` or `1.0.0+build.42`. It labels the version history.
- Refused: a `version` component with a leading zero, such as `01.0.0`, rather than normalised. Write `1.0.0`.
- Without `version`, the startup banner shows `v1.0.0`, for display only: the config API and the JSON Schema leave it absent.
- `description` is one line, shown in the operator console, in metadata and on the startup banner under the app's name. A line break is refused, not stripped.
- Changes to `name`, `version` and `description` are kept in an append-only history that survives a redeploy.
- `badge` controls the "Built with Sovrium" link on every page: `badge: false` removes it, and `badge: { placement: footer }` moves it into a footer line. See **Built with Sovrium Badge**.

## Prove it live

`sovrium start` prints the banner with `v2.1.0` and the description under the app's name; the sign-in card reads `Acme CRM`.
