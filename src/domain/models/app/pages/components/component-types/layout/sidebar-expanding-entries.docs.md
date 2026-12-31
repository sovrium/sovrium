# Expanding Sidebar Entries

> Give a sidebar entry sub-entries behind a toggle, written by hand or fetched on first open, down to a third level.

Use when the person asks: "list every table under Records in the menu", "Settings should open onto Profile and Password", "show my projects under each client in the menu".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: records
    path: /records
    components:
      - type: sidebar
        groups:
          - label: Data
            items:
              - label: Records
                href: /records # a link, with a toggle beside it
                expandLabel: 'Show tables in {label}' # must carry {label}
                source: # fetched on first open
                  endpoint: /api/tables
                  labelKey: name
                  hrefTemplate: /records/{name}
                  emptyLabel: No tables yet. # also loadingLabel, errorLabel
                  loading: skeleton
              - label: Settings # no href: the row opens its children
                children:
                  - label: Profile
                    href: /settings/profile
                    children: [{ label: Password, href: '/settings/profile#password' }] # third level, always open
```

## Constraints

- `children` under an entry adds sub-entries behind a toggle; an entry's `source` fetches them on first open.
- An entry with `href` stays a link with a toggle beside it. Without `href`, the whole row is the toggle.
- The disclosure holding the current page opens on arrival.
- A third level is always open.
- A props bag (`items[].props`, `childrenProps`, `source.itemProps`) is for stable `data-*` names.

## Constraints on refusals at startup

- `children` and `source` on one entry. Choose one.
- `defaultExpanded`, `expandLabel`, `collapseLabel` or `childrenProps` on an entry with nothing to expand.
- An `expandLabel` or `collapseLabel` without `{label}`.
- An entry with no `href` below the top level, or with neither `href` nor `children` nor `source`.
- `activeMatch`, `expandLabel` or `collapseLabel` on a row with no `href`: it is never the current page, and its label is its name.
- A third level with disclosure fields or a `source`, or `childrenProps` without `children`.
- A props bag naming `href`, `class`, `className`, `aria-current`, `aria-expanded` or `aria-controls`.

## Prove it live

On `/settings/profile` the Settings entry is open on arrival, Profile is marked current and Password shows below it.
