# Page References

> The reference families a page resolves (`$record`, `$vars`, `$currentUser`, `$t:` and the browser-side `$session`), plus the two page inputs that put a value in the URL, `query` and `window`.

A page's text and props can name values that are filled when the page is drawn:

```yaml
- type: text
  content: 'Invoice $record.number for $currentUser.email, $t:invoice.due $record.due_on'
```

| Reference             | Resolves to                               |
| --------------------- | ----------------------------------------- |
| `$record.<field>`     | A field of the bound record               |
| `$vars.<key>`         | A variable declared in the page's `vars`  |
| `$currentUser.<path>` | The signed-in user, per request           |
| `$t:<key>`            | A translation, else the key itself        |
| `$session.<field>`    | The signed-in user, filled in the browser |
| `$frontmatter.<key>`  | A markdown page's frontmatter             |

## Formatted values and `.raw`

In a sentence a reader reads (text, a confirm's title and message, a `description-list` detail, `meta.title` and `meta.description`), `$record.<field>` prints by its field type, in the page's language:

| Field type                                                                                                                        | Prints as                                                                                      | Example                                |
| --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------- |
| `date`                                                                                                                            | A short date                                                                                   | `Mar 14, 2025`                         |
| `datetime`, `created-at`, `updated-at`                                                                                            | A date and a time                                                                              | `Mar 20, 2025 at 02:05 PM`             |
| `currency`                                                                                                                        | The field's amount                                                                             | `€1,250.50`                            |
| `percentage`                                                                                                                      | The number with `%`, with the field's `precision` decimals                                     | `12.5%`                                |
| `checkbox`                                                                                                                        | Yes or no, in the page's language                                                              | `Yes`                                  |
| `single-select`, `status`                                                                                                         | The option's label                                                                             | `Sent to client`                       |
| `multi-select`                                                                                                                    | The options' labels, as the language writes a list                                             | `Urgent, Needs review, and Legal hold` |
| `duration`                                                                                                                        | Hours and minutes, or hours, minutes and seconds when the field's `displayFormat` is `h:mm:ss` | `1:30`                                 |
| `relationship`                                                                                                                    | The linked record's display field, a to-many link's labels joined                              | `Acme Robotics`                        |
| `user`                                                                                                                            | The person's name                                                                              | `Ada Lovelace`                         |
| every other type (`number`, `integer` included)                                                                                   | The stored value                                                                               | `1250`                                 |
| `$record.<field>.raw` prints the stored value (`12.5`, `true`), and may end each member of a fallback chain: `$record.paid_at.raw | $record.issued_on.raw`.                                                                        |

:::details Where a value keeps its stored form, and in which time zone it prints

- Props (an `href`, a `src`), attributes inside HTML `content`, an action's `path`, `url` and `inputData`, a form field's `defaultValue`, filters, and other `meta` values keep the stored value (`2025-03-14`).
- Times print in the operator's zone (`SOVRIUM_TIMEZONE`, UTC when unset), or the `timeZone` a `datetime` field declares. `local` prints in each reader's zone in text, and in the operator's zone in `meta` and confirms.
- A linked record the reader may not read, or a relationship with no `displayField`, prints its stored id.
- A value that begins an `href`, `src`, `action` or `formaction` in HTML `content`, or a component's own address property (a link's `href`, an image's `src` or `srcDark`, a video's `poster`), is written only when it is a web address or a path on this site. Otherwise a component's property is left out. After your own path (`/members/$record.slug`), it is written as is. To link a stored e-mail address, write `href: mailto:$record.email`. The values of `$collection.previous`, `.next` and `.resume`, of `$signing` and of `$invitation` follow the same rule, and so do the copies a `repeat` draws.

:::

## Query parameters as page inputs

`query` opens URL parameters as `$query.<name>`, each with a closed list of values and a default:

```yaml
name: my-app
pages:
  - name: dashboard
    path: /dashboard
    query:
      period:
        default: 7d
        enum: [24h, 7d, 30d]
    components:
      - { type: text, content: 'Showing the last $query.period' }
```

`/dashboard?period=30d` renders `30d`. An unknown value renders the default; the page never answers 400.

`params` constrains a `:segment` to the values a read endpoint supplies. Any other value answers `404`.

:::details When `query` or `params` is refused at startup

`default` must be one of its `enum` values, and each name must be lowercase kebab-case.

:::

<!-- sovrium:options PageQueryPropSchema depth=2 -->

<!-- sovrium:options PageParamPropSchema depth=2 -->

## A relative look-back window

`window` selects a time span from the URL and resolves it into instants, once per render, for analytics readers.

```yaml
name: my-app
pages:
  - name: analytics
    path: /analytics
    window:
      param: period
      default: 7d
      presets:
        - { id: 24h, granularity: hour, label: last 24 hours } # a number then h, d or w
        - { id: 7d }
        - { id: 30d }
    components:
      - type: text
        content: Measured over the $window.label.
```

| Reference             | Value                                             |
| --------------------- | ------------------------------------------------- |
| `$window.start`       | ISO instant the window opens at                   |
| `$window.end`         | ISO instant it closes at: when the page was drawn |
| `$window.granularity` | `hour`, `day`, `week` or `month`                  |
| `$window.label`       | The phrase naming the window                      |
| `$window.id`          | The active preset id                              |

An unknown value falls back to the default, as for `query`.

:::details When a window is refused at startup

- A preset in months or years: they have no fixed length. Use `30d` or `4w`.
- A `default` naming no preset, two presets with one id, or a `param` equal to a `query` name.

:::

<!-- sovrium:options PageWindowSchema depth=2 -->

## Current-user scoping

`$currentUser` resolves per request, on the server, and is never cached across users.

```yaml
name: my-app
tables:
  - name: projects
    fields:
      - { name: name, type: single-line-text }
pages:
  - name: Projects
    path: /projects
    components:
      - type: table
        dataSource:
          table: projects
          filter:
            - { field: id, operator: in, value: '$currentUser.assignments.projects' }
```

| Path                                      | Value                                                         |
| ----------------------------------------- | ------------------------------------------------------------- |
| `$currentUser.id`, `.email`, `.role`      | The signed-in user's id, email and role name                  |
| `$currentUser.isUnrestricted`             | `true` for a global admin                                     |
| `$currentUser.assignments.<table>`        | The record ids assigned to them in that table; pair with `in` |
| `$currentUser.assignments.<table>.<role>` | The same, granted under that role only                        |
| `$currentUser.activeAssignment`           | The tenant switcher's active scope, or nothing                |

:::details When a `$currentUser` filter answers 401

A page whose filter names `$currentUser` answers `401` to a visitor who is not signed in, apart from the `access` gate. A sidebar section in the same case is dropped silently. A filter on `.email` matches nothing for a user with no email.

:::

## Session-bound text

`$session.<field>` (`email`, `name`, `role`, `roleLabel`, `id`) is filled in the browser after the page is served, so a cached page never carries one reader's identity to the next. Wrap a token and its punctuation in brackets to drop both when it is empty:

```yaml
- type: text
  element: h1
  content: 'Welcome[, $session.name]' # Welcome, Alice Johnson; or just Welcome
```

`roleLabel` is the role as the app names it, in the reader's language. Brackets with no `$session` token inside (`Status [draft]`) print as written. Segments do not nest.

## An invitation in the address

`invitation: {}` reads the invitation whose token is in the address (`?token=`, or the key `param` names). One page can show the pending, expired and invalid screens:

```yaml
- type: text
  content: '$invitation.inviter.name invited you to $invitation.workspace, until $invitation.expiresAt.'
  visibility:
    condition: { field: $invitation.status, operator: eq, value: pending } # also expired, invalid
```

The references are `$invitation.inviter.name`, `.inviter.image`, `.email`, `.role`, `.role.isAdminTier`, `.workspace`, `.expiresAt` (with `.relative` and `.iso`), `.accountExists` and `.status`.

Condition on `$invitation.role.isAdminTier`, not on `role: admin`: it is true for every role that lands in the operator console. Invitation emails link to the first page declaring `invitation` whose path has no `:segment`, else to `/accept-invitation`.

:::details What an invalid or hostile invitation shows

- An invalid token (unknown, accepted or revoked) empties every other reference, so the page never reveals whether it existed. The `acceptInvitation` and `declineInvitation` forms are left out unless the status is `pending`.
- Every value prints as text, even inside HTML, and never fills an analytics `initScript` or a `customElements` body.

:::

## Related reading

- **Data Binding**: the `dataSource` that produces `$record`.
- **Pages Overview**: `vars` and the rest of the page property table.
- **Languages**: the `$t:` keys and how a page resolves its language.
- **Layouts, Sidebars & Access**: the `access` gate and its different answer.
