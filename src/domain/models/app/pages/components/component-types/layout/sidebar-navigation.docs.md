# Sidebar Navigation

> The `sidebar` layout component: navigation groups of links, the current-entry mark, badges, part styling and entries shown only where they belong.

Use when the person asks: "add a menu down the left with Invoices and Clients", "highlight the page I'm on", "show the number of failed runs next to the link", "only admins should see the Settings link".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: invoices
    path: /invoices
    components:
      - type: sidebar
        groups:
          - label: Billing
            items:
              - { label: Home, href: /, icon: home }
              - { label: Invoices, href: /invoices, activeMatch: prefix } # stays marked under /invoices/…
              - { label: Beta reports, href: /reports, badge: Beta }
              - label: Failed runs
                href: /runs?status=failed
                badge: { endpoint: /api/admin/automations/runs?status=failed, variant: destructive } # zero draws nothing
              - { label: Settings, href: /settings, capability: admin-console }
```

<!-- sovrium:options type:sidebar depth=6 -->

## Constraints on the current entry

- A `sidebar` renders its `groups` as one navigation landmark of real links. Reference: shadcn/ui Sidebar.
- The entry matching the address carries `aria-current="page"`. `activeMatch: exact` is the default; `prefix` keeps it marked on the pages below.
- Never put `prefix` on `href: /`: it would mark every page.
- An `href` written as a `$t:` key matches its address in each language.
- When several entries match, only the one with the longest `href` is marked. A prefix section gives the mark to the entry for the page below it, and its list stays open. Entries with the same `href` share the mark.
- Every sidebar link moves to its page without reloading the document, and the mark follows every move: **Client-side Navigation**.

## Constraints on groups, badges and styling

- A group takes written `items`, fetched entries from a `source` (written ones come first), or both: **Fetched Sidebar Entries**. Landmarks and folding groups: **Sidebar Sections and Landmarks**. Sub-entries: **Expanding Sidebar Entries**. Folding, the icon rail and the phone drawer: **Sidebar Folding and Narrow Screens**.
- `badge` is a word (`Beta`) or a count: `{ endpoint, valuePath, variant }`, with `valuePath` defaulting to `total`.
- `classes`, or `design.components.sidebar` for every sidebar, styles its parts: `inner`, `nav`, `link`, `groupLabel` and `badge`. `states.current.link` styles the current entry.

## Constraints on showing an entry only where it belongs

- `showWhen: { section: /handbook }` keeps an entry at that path and below, and removes it elsewhere.
- `capability` on the entry (`admin-console`, `administer-accounts`, `edit-operations`) removes it, with its children, for a caller without that power.
- `showWhen` and `capability` combine by AND. A capability outside the three is refused.

## Prove it live

On `/invoices/2026-014` the Invoices entry carries `aria-current="page"`; signed in as a `member`, the Settings entry is absent.
