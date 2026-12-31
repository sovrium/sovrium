# Layouts, Sidebars & Access

> Decide who may load a page with `access`, protect it with a shared password, and wrap its body in a sidebar listing records with `layout`.

Use when the person asks: "only signed-in people can see the billing page", "managers only", "put a password on the members page", "a sidebar listing every project".

## Operation

`add_page` takes `who: signed-in` (the default) or `anyone`. Roles, groups, passwords and sidebars have no operation yet: edit the config.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - name: projects
    fields:
      [{ id: 1, name: name, type: single-line-text }, { id: 2, name: slug, type: single-line-text }]
pages:
  - name: workspace
    path: /workspace
    access: { require: [admin, member], redirectTo: /login } # or all, authenticated, group:<name>
    layout:
      sidebar:
        - dataSource: { table: projects, sort: [{ field: name, direction: asc }] }
          template:
            { label: $record.name, href: '/workspace/$record.slug', archivedField: archived }
          activeIndicator: $currentUser.activeAssignment # marks the tenant switcher's scope
    components: [{ type: container, element: main }]
```

<!-- sovrium:options PageAccessExtendedSchema depth=2 -->

<!-- sovrium:options PageLayoutSchema depth=3 -->

## Constraints on `access`

- `access` is `all` (default), `authenticated`, a list of roles or `group:<name>` entries, or an object with `require` and `redirectTo`. An administrator passes any role list.
- A signed-out visitor is redirected to `redirectTo`, with `?redirect=` set so sign-in sends her back. A signed-in reader without the role gets `404`, so the page's existence is never disclosed.
- `password: $env.NAME` in the object form asks for a shared password before showing anything. The page leaves the sitemap, search, feeds and `sovrium build`.
- Refused: a password page that reads a table everyone, or any signed-in account, may read (the password guards the page, not the records). Refused: a `group:` entry naming no declared group.
- A `redirect` naming another site, or the sign-in page itself, is ignored. A `callbackURL` on the sign-in link wins over it. Under a language prefix, the visitor goes to that language's `redirectTo` page.
- `access` never answers `401`. A `401` comes only from an unresolvable `$currentUser` in a data source.

## Constraints on the sidebar

- `layout.sidebar` is a list of sections, each listing one entry per record of its table, as the records API lists them to the visitor.
- Filtered on `$currentUser.assignments.<table>`, a section shows her assigned records. A section that cannot resolve its `$currentUser` is dropped; the page still renders.
- `archivedField`: a truthy value hides the entry.
- A value filled into `href` is one path segment. An address on another site opens in a new tab. `mailto:$record.email` and `tel:$record.phone` are links. An entry whose address leads nowhere is listed without a link.
- To show or leave out one component instead of the whole page: **Showing a Component to Some Readers**.

## Prove it live

Signed out, `/workspace` redirects to `/login?redirect=/workspace`; signed in as a `viewer`, it answers `404`; as a `member`, it shows the project sidebar.
