# Lists

> The `list` component: a vertical run of records, each row drawn from a template (a title, a subtitle, an image, a badge, details).

Use when the person asks: "show the latest articles as a simple list", "list the scripts and fill the message box when I click one", "show a notice only while an integration is not linked", "put the details under the title".

## Operation

No operation ships for this yet: edit the config below. `add_page` with `pattern: list` makes a grid (**Tables & Filter Bars**), not this component.

## Config

```yaml
tables:
  - name: articles
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: author, type: single-line-text }
      - { id: 3, name: published_at, type: datetime }
pages:
  - name: articles
    path: /articles
    components:
      - type: list
        dataSource:
          table: articles
          sort: [{ field: published_at, direction: desc }]
          limit: 20 # one page; Load More appends the next 20
        listDisplay:
          itemLayout: stacked # the title takes the full width, details below
          emptyMessage: No article yet
          loadMore: button
          itemTemplate:
            title: '$record.title'
            subtitle: '$record.author'
            metadata: [{ field: published_at, format: relative-date }]
        onRowClick: { type: navigate, path: '/articles/$record.id' }
```

<!-- sovrium:options type:list depth=3 -->

## Constraints on rows

- `itemTemplate` takes `title`, `subtitle`, `image`, `badge` and `metadata`. A `metadata` entry takes the formats a table column takes, in the page language, and a `className` to set one detail apart. A `user` field prints the account's name. A select field prints its option's label, in the page language.
- A `currency` entry on a plain number field reads in `options.currency`, else US dollars. A `currency` field keeps its own code. A `format` word the list does not know is ignored.
- `itemLayout: inline`, the default, keeps one line. `classes.parts` styles the `list`, `item`, `title`, `subtitle` and `meta` parts.
- An item-template entry printing a field the reader may not read is left out of her rows. A list over a table she may not read is left out of her page.
- `highlight` and `divider` validate and have no effect. Remove them.
- Paging, groups and nested lists: **Paging and Grouping a List**. A field drawn whole under each row: **A List as a Feed**.

## Constraints on clicks and empty lists

- `onRowClick` takes `{ action: openSheet, component }`, `{ type: navigate, path }`, or `{ type: fill, target, field, value }`, which writes a value of the row into a form control on the page (`value: $record.content`).
- `listDisplay.emptyMessage` speaks when no record matches. `hideWhenEmpty: true` draws nothing instead, so a filtered list becomes a notice that shows only while its condition holds.

## Constraints on account lists

- `dataSource: { auth: sessions }` lists the reader's own signed-in sessions; `passkeys`, `apiKeys`, `members` and `invitations` work the same way.
- Each session row carries `data-session-current`, so the current device can be styled apart.
- `members` and `invitations` are drawn only for a reader allowed to administer accounts.

## Prove it live

Open `/articles`: the 20 latest articles, newest first, each with its author and "3 days ago", and **Load More** below.
