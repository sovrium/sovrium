# Layouts, Sidebars & Access

> Wrap a page body in a data-bound sidebar with `layout`, gate who may load the page with `access`, and alternate one component on what the caller may do or what the app declares.

`access` decides who may load a page. `layout` wraps its body in a sidebar listing records. `visibility` shows or leaves out one component.

```yaml
name: my-app
auth:
  strategies:
    - type: emailAndPassword
pages:
  - name: Billing
    path: /billing
    access: { require: authenticated, redirectTo: /login }
    components:
      - { type: text, element: h1, content: 'Billing' }
```

## Access control

`access` is `all` (the default), `authenticated`, a list of roles or `group:<name>` entries, or an object with `require` and `redirectTo`. An administrator passes any role list.

A visitor who is not signed in is redirected to `redirectTo`, with `?redirect=` set so sign-in sends her back. A signed-in reader without the role gets `404`, so the page's existence is never disclosed.

`password: $env.NAME` in the object form asks for a shared password before showing anything. The page leaves the sitemap, search, feeds and `sovrium build`.

:::details When `access` is refused, redirects elsewhere, or answers 401

- A password page that reads a table everyone, or any signed-in account, may read is refused: the password guards the page, not the records.
- A `group:` entry must name a declared group.
- A `redirect` naming another site, or the sign-in page itself, is ignored. A `callbackURL` on the sign-in link wins over it.
- Under a language prefix, the visitor goes to that language's `redirectTo` page.
- `access` never answers `401`. A `401` comes only from an unresolvable `$currentUser` in a data source.

:::

<!-- sovrium:options PageAccessExtendedSchema depth=2 -->

## The `layout` sidebar

`layout.sidebar` is a list of sections, each listing one entry per record of a table.

```yaml
name: my-app
tables:
  - name: projects
    fields:
      - { name: name, type: single-line-text }
      - { name: slug, type: single-line-text }
pages:
  - name: Workspace
    path: /workspace
    layout:
      sidebar:
        - dataSource:
            table: projects
            sort: [{ field: name, direction: asc }]
          template:
            label: '$record.name'
            href: '/workspace/$record.slug'
            archivedField: archived # a truthy value hides the entry
          activeIndicator: '$currentUser.activeAssignment' # marks the tenant switcher's scope
    components:
      - { type: container, element: main }
```

A section lists what the records API lists the visitor. Filtered on `$currentUser.assignments.<table>`, it shows her assigned records. A section that cannot resolve its `$currentUser` is dropped; the page still renders.

:::details Where an entry's `href` leads

- A value filled into a path is one segment.
- An address the record holds on another site opens in a new tab.
- `mailto:$record.email` and `tel:$record.phone` are links.
- An entry whose address leads nowhere is listed without a link.

:::

<!-- sovrium:options PageLayoutSchema depth=3 -->

## Showing a component to some readers

`visibility` keeps a component for some readers. A component left out is absent from the HTML with everything inside it, not hidden. That holds at any depth: in a breakpoint's `responsive` children, in a component's named slots (`header`, `footer`, `action`, `actions`, `media`), in a gallery's or a board's card template, and in what a `specimen` draws. In a card template, `visibility.record` is judged per card.

```yaml
components:
  - type: text
    content: 'Salary review calendar'
    visibility: { roles: [admin] } # unlike access, an admin passes only a list naming admin
  - type: text
    content: 'Press embargo until launch day'
    visibility: { roles: ['group:communications'], when: authenticated }
  - type: text
    content: Two-step verification is on.
    visibility: { condition: { field: $user.twoFactorEnabled, operator: eq, value: true } }
```

`when` is `authenticated` or `unauthenticated`. `condition` compares a field of the reader's account by `eq` or `neq`, keeping its type: `'true'` is not `true`. Inside `tabs`, a withheld body takes its tab with it.

## Gating on what the caller may do

`visibility.capability` keeps a component for callers who hold a power; `unlessCapability` for those who do not:

```yaml
components:
  - type: button
    props: { id: invite }
    content: Invite a member
    visibility: { capability: administer-accounts }
  - type: text
    content: You can view members but not invite them.
    visibility: { unlessCapability: administer-accounts, when: authenticated }
```

`admin-console` reaches the operator console. `administer-accounts` creates, bans and re-roles users. `edit-operations` retries runs, pauses automations and edits links. A grid's action column takes the same keys.

:::details When a capability gate is refused

- A value outside the three is refused at startup. So is the same power in `capability` and `unlessCapability`.
- `capability` on a grid's field column is refused: hide a field with the table's field permissions.
- An anonymous visitor holds no power.

:::

## Alternating on what the app declares or can run

`declares` and `unlessDeclares` ask what the app declares; `runtime` and `unlessRuntime` ask what this deployment can run (`ai` or `email`).

```yaml
name: my-app
pages:
  - name: Assist
    path: /assist
    components:
      - type: ai-chat
        agent: assistant
        visibility: { runtime: ai } # a model is reachable here
      - type: command
        visibility: { unlessRuntime: ai }
      - type: text
        content: This app declares no automations yet
        visibility: { unlessDeclares: automations }
```

`declares` takes the vocabulary of a page's `requires` (see **Pages Overview**). `auth.signUp` holds only with `allowSignUp: true`. `auth.passwordReset` holds when a page draws the reset form. `auth.scopeTables`, on a component bound to a table, holds only when that table is scoped.

Every app has the built-in System Agent, so `runtime: ai` replaces `declares: agents` for an assistant. `runtime` never decides whether a page exists.

:::details When `declares` or `runtime` is refused

- A value outside the vocabulary, or outside `ai` and `email`, is refused at startup.
- The same capability in both halves of a pair is refused: it could never render.

:::

## Related reading

- **Pages Overview**: the full page property table.
- **Data Binding**: `$currentUser` scoping and its `401`.
- **Auth, Roles & RBAC**: the role names `access` accepts.
- **Groups**: the `group:` references `access` accepts.
- **Layout Components**: the sidebar component rendered inside the body.
