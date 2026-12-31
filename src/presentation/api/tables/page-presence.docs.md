# Page Presence

> Show who else is on a page or a record right now, as a row of avatars, and what happens when two people edit the same value at once.

Use when the person asks: "see who else is looking at this order", "show colleagues' avatars on the page", "warn me when someone else is editing", "who is online on this record".

## Operation

No operation ships for this yet: set `presence: true` on the page. It shows who else is on it, as an avatar group with one avatar per person (Reference: shadcn/ui Avatar). On a page showing one record, such as `/orders/42`, presence belongs to that record.

## Config

```yaml
tables:
  - name: orders
    fields: [{ id: 1, name: reference, type: single-line-text }]
pages:
  - name: order
    path: /orders/:id
    presence: true
    dataSource: { table: orders, mode: single, param: id }
    components: []
```

## Constraints

- `GET /api/realtime/presence?pagePath=…` answers only for a declared page with `presence: true` that you may open. Otherwise `404`, naming nobody.
- On a record page, you must be able to read that record. An address naming no record answers `404`.
- Losing access, or the record moving out of your view or off the address, ends your presence stream; the others get your `leave`.
- Ten presence streams per person, apart from the ten record subscriptions. The eleventh of either answers `429` with `Retry-After`.
- In an app serving several customer organisations (**Organizations**), a person sees the people of her own, whether or not the page shows a record. Staff see everybody and are shown to no customer.
- Presence goes stale after one minute, with at most fifty entries per page, counted for each organisation.
- When a concurrent edit overwrites a pending optimistic change, the server sends `conflict` and its value wins. To refuse the overwrite instead, send `updatedAt` on the `PATCH` (**Updating a Record**).

## Prove it live

Open `/orders/42` signed in as two people: each sees the other's avatar; closing one tab removes it from the other within a minute.
