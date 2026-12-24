# Clients page

> A page of the app that lists every client in a grid the team can sort and page through.

Use when the person asks: "a page that lists all my clients", "show my contacts in a table", "I want a screen with every customer".

## What it means

A page is an entry of `pages` with a `path`. A `table` component on it shows the records of `clients`, one row each. `access` keeps the page to people signed in.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
tables:
  - name: clients
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: email, type: email }
      - { id: 3, name: city, type: single-line-text }
    permissions:
      { read: authenticated, create: authenticated, update: authenticated, delete: [admin] }
pages:
  - name: clients
    path: /clients
    access: authenticated
    components:
      - { type: text, element: h1, content: Clients }
      - type: table
        dataSource: { table: clients, sort: [{ field: name, direction: asc }] }
        columns:
          - { field: name, label: Client }
          - { field: email }
          - { field: city }
```

## Engine features

- **Pages Overview**: a page, its `path` and `components`.
- **Tables & Filter Bars**: the `table` grid and its `columns`.
- **Layouts, Sidebars & Access**: `access` on a page.
- **Table Permissions**: who reads the records the grid shows.

## Prove it live

`sovrium validate` passes. Signed in, `/clients` shows a Clients heading and one row per client, sorted by name.

## When they say it's wrong

- "Hide the email column": remove its line from `columns`.
- "Anyone should see it": `access: all` and `read: all` on the table; that publishes the list.
- "Show my clients as cards": a `gallery` (**Product photos gallery**).
