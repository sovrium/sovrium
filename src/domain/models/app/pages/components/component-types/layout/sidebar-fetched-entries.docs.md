# Fetched Sidebar Entries

> How the entries a sidebar group fetches from a `source` say which page you are on, and how each of them can open onto a second fetched list.

A group's `source` turns each row of an endpoint into a sidebar entry. Fetched entries mark the current page like authored ones, and can open onto a second fetched list.

## Reading the rows

`source` reads its rows from the answer's `rowsKey` (`items` when omitted). An endpoint answering a JSON array gives its rows as they are.

```yaml
groups:
  - label: All tables
    source:
      endpoint: /api/tables # the tables the reader may read
      labelKey: name
      hrefTemplate: /{name}
```

## Marking a fetched entry

`activeMatch` on a `source` applies to every entry it yields: `exact` (the default), or `prefix` to stay current anywhere below the entry. When several entries match, the one with the longest `href` wins, authored or fetched.

```yaml
groups:
  - label: Engineering
    items:
      - { label: Overview, href: /engineer, activeMatch: prefix }
  - label: Projects
    source:
      endpoint: /api/tables/projects/records
      rowsKey: records
      labelKey: name
      hrefTemplate: /engineer/projects/{slug}
      activeMatch: prefix # current on /engineer/projects/harbour-wall/drawings
```

`/projects/harbour-wall` never claims `/projects/harbour-wall-archive`. Until fetched entries arrive, the authored entry holds the mark.

## Entries for the reader

A `query` value may name the reader: `$currentUser.id`, `.email`, `.role` or `.isUnrestricted`. The server fills it before sending the page, so each reader sees their own rows and the reference never reaches the browser.

```yaml
groups:
  - label: My apps
    source:
      endpoint: /api/tables/hosted_apps/records
      rowsKey: records
      labelKey: name
      hrefTemplate: /apps/{name}
      query: { filter: 'owner:$currentUser.id' }
```

It works on a group's `source`, an entry's `source` and a `childrenSource`. A visitor who is not signed in gets an empty group.

## A second fetched level

`childrenSource` makes each fetched entry a disclosure. The entry stays a link, with an `Expand {label}` toggle beside it. Its list is fetched the first time it opens, or on arrival when the reader is on that entry's page.

```yaml
groups:
  - label: Clients
    source:
      endpoint: /api/tables/companies/records
      rowsKey: records
      labelKey: name
      hrefTemplate: /clients/{name}
      childrenSource:
        endpoint: /api/tables/projects/records
        rowsKey: records
        query: { filter: 'company:{name}' } # {name} reads the PARENT row
        labelKey: name
        hrefTemplate: /projects/{name} # every other placeholder reads the child row
```

`childrenSource` takes the fields of a `source`, from `endpoint` to `loading`.

## An icon and a badge per row

`icon` (a Lucide name or one emoji) and `badge` are filled from the row with the `{field}` grammar. `{unreadCount}` is the reader's own count of unread children, from a `readState` relationship.

```yaml
groups:
  - label: Spaces
    source:
      endpoint: /api/tables/spaces/records
      rowsKey: records
      labelKey: name
      hrefTemplate: /spaces/{id}
      icon: '{emoji}'
      badge: '{unreadCount}' # empty or 0 draws nothing
```

:::details Limits and refusals

- The sidebar stops at two fetched levels: `childrenSource` is refused on an entry's own `source` and inside itself. Use the `tree` component for a deeper list.
- An `itemProps` naming an attribute the sidebar owns (`href`, `aria-current`, `class`…) is refused at startup.
- An icon written as anything but a Lucide name or one emoji is refused at startup. A row whose value is neither draws no icon.

:::
