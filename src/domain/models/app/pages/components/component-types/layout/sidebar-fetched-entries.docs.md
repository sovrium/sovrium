# Fetched Sidebar Entries

> How the entries a sidebar group fetches from a `source` say which page you are on, and how each of them can open onto a second fetched list.

Use when the person asks: "list every client in the menu", "show only my own apps in the sidebar", "each client should open onto its projects", "put the unread count next to each channel".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: clients
    path: /clients
    components:
      - type: sidebar
        groups:
          - label: Clients
            source: # one entry per row the endpoint answers
              endpoint: /api/tables/companies/records
              rowsKey: records # items when omitted
              labelKey: name
              hrefTemplate: /clients/{name}
              activeMatch: prefix # current anywhere below the entry
              query: { filter: 'owner:$currentUser.id' } # filled on the server
              icon: '{emoji}' # a Lucide name or one emoji, from the row
              badge: '{unreadCount}' # empty or 0 draws nothing
              childrenSource: # each entry opens onto a second fetched list
                endpoint: /api/tables/projects/records
                rowsKey: records
                query: { filter: 'company:{name}' } # {name} reads the PARENT row
                labelKey: name
                hrefTemplate: /projects/{name} # every other placeholder reads the child row
```

## Constraints on rows and the current entry

- `source` reads its rows from the answer's `rowsKey` (`items` when omitted). An endpoint answering a JSON array gives its rows as they are. `/api/tables` lists the tables the reader may read.
- `activeMatch` on a `source` applies to every entry it yields: `exact` (the default), or `prefix`.
- When several entries match, the one with the longest `href` wins, authored or fetched. `/projects/harbour-wall` never claims `/projects/harbour-wall-archive`.
- Until fetched entries arrive, the authored entry holds the mark.

## Constraints on the reader and the second level

- A `query` value may name the reader: `$currentUser.id`, `.email`, `.role` or `.isUnrestricted`. The server fills it before sending the page, so each reader sees their own rows and the reference never reaches the browser.
- It works on a group's `source`, an entry's `source` and a `childrenSource`. A visitor who is not signed in gets an empty group.
- `childrenSource` makes each fetched entry a disclosure. The entry stays a link, with an `Expand {label}` toggle beside it. Its list is fetched the first time it opens, or on arrival when the reader is on that entry's page.
- `childrenSource` takes the fields of a `source`, from `endpoint` to `loading`.
- `icon` and `badge` are filled from the row with the `{field}` grammar. `{unreadCount}` is the reader's own count of unread children, from a `readState` relationship.

## Constraints on refusals

- The sidebar stops at two fetched levels: `childrenSource` is refused on an entry's own `source` and inside itself. Use the `tree` component for a deeper list.
- An `itemProps` naming an attribute the sidebar owns (`href`, `aria-current`, `class`…) is refused at startup.
- An icon written as anything but a Lucide name or one emoji is refused at startup. A row whose value is neither draws no icon.

## Prove it live

Signed in, `/clients` lists your clients; on `/clients/harbour-works/drawings` the Harbour Works entry is marked and its projects are open.
