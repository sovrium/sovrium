# Upgrade from 0.52: pages, views and forms

> What a page, a view or a form draws differently in Sovrium 0.53 with the same config, and the key to write when a reader should see more.

Use when the person asks: "a column is missing on my public page after the update", "the groups of my list are gone", "the save for later button disappeared", "another page answers at this address".

## Operation

No operation ships for this yet: open each page as the people it is for, then edit the config where a part is missing.

```yaml
tables:
  - name: workshops
    fields:
      [{ name: title, type: single-line-text }, { name: price, type: currency, currency: EUR }]
    permissions:
      read: all
      fields: [{ field: price, read: all }] # `authenticated` or a role here hides it from visitors
```

## Upgrading from 0.52: who a page draws a field for

- **In an app with no `auth` block, a page draws only the columns, filters, choices and views its visitor may read.** There is no role to add there. A field is drawn when the table's `permissions.fields` gives it no `read`, or `read: all`: for one meant for the site, write `all` or remove its entry. A view meant for the site says `read: all` in its own `permissions`.
- **With no `auth` block, a field whose `write` is `authenticated` does not accept a visitor's value**, and pages show no input, button or cell editor for a field the visitor may not write. `write: all` keeps it open.
- **In an app with `auth`, a part follows the `read` of the field it stands on**: a total, a filter, a line of a description list, a part shown under a condition, a drawer's content. To show it, add the reader's role to the field's `read`, in `permissions.fields`.
- **A button, a menu item or a row action that writes a field the reader may neither read nor write is not drawn.** Add her role to the field's `write`.
- **A sheet's delete and update show only to readers the table lets delete or update.**

## Upgrading from 0.52: readers only a view lets in

These concern someone the table's `read` refuses and a view admits. Who may read the table sees no change.

- **A component on a view is made of the fields the view lists.** A column, a colour or a total on another field is not drawn, and a map, a tree, a calendar or a chart placed by one leaves the page. Add the field to the view's `fields`. A view with no `fields` gives every field she may read.
- **A view grouped by a field its `fields` leaves out comes ungrouped.** Add the field to `fields` to group it: she then sees its values too.

## Upgrading from 0.52: what the same page does

- **A page whose path is written out answers before one with a parameter, wherever it is declared.** `/people/to-review` declared after `/people/:id` was never shown; it is after the update, and a record whose id is `to-review` has no page.
- **A button's `confirm` is asked before any action**, one that starts an automation, signs out or opens a page included. Remove `confirm` where a press should act at once.
- **Decimals take the decimal mark of the page's language**: `1,25` in French. The API still answers `1.25`.

## Upgrading from 0.52: forms

- **"Save for later" is offered only when the app has a mail server**, since the way back is a link sent by email. Set the `SMTP_*` variables.
- **A form keeps the files of a question bound or mapped to a table field that names no bucket in the built-in `system` bucket**, not in the first bucket the app declares, whose limits and permissions no longer apply to them: name it with `bucket` on the field to keep them. Files already sent stay where they are.

## Prove it live

Open each public page in a private window: the columns, groups and filters meant for visitors are there.
