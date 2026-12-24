# Laying Out a Form

> Titled sections, labels beside their controls, a save bar that stays in view, and a main column with an aside, for a long edit form.

Use when the person asks: "group the client fields into Identity and Billing", "put the labels on the left like a settings page", "keep the save button visible while I scroll", "put status and date in a side column".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: articles
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: body, type: long-text }
      - { id: 3, name: status, type: single-select, options: [Draft, Published] }
      - { id: 4, name: published_at, type: date }
pages:
  - name: article
    path: /articles/:id
    components:
      - type: form
        dataSource: { table: articles, mode: single, param: id }
        action: { type: crud, operation: update, table: articles }
        layout: main-aside
        asideWidth: 22rem # 20rem by default
        stickyActions: true # the submit moves into the pinned bar
        fields:
          - { field: title }
          - { field: body }
          - { field: status, region: aside }
          - { field: published_at, region: aside }
```

## Constraints on sections

- `sections` groups fields under a `title`, an optional `description` and its `fields`, as `[{ title: Identity, fields: [company_name, siret] }]`. Sections only arrange: every field is still submitted.
- A field left out of every section is drawn after the last one.
- Refused when the config loads: a name the form does not draw, or one listed in two sections.
- For steps or fields shown on a condition, declare the form in `forms[]` and use its `fieldGroups`: **Form Field Groups**.

## Constraints on placement

- `labelPlacement: side` puts each label on the left and its control on the right. Below `md` the form stacks again.
- `stickyActions: true` pins the save bar to the bottom of the screen. It counts unsaved changes, offers **Discard**, and asks before the reader leaves with changes unsaved.
- `layout: main-aside` puts the fields whose `region` is `aside`, and the submit button, in a narrow column beside the rest from `lg` up. `asideWidth` sets that column.
- `showHeader: false` drops the form's own title.
- Styling each part and where `props.className` lands: **Styling a Form by Part**.
- Reference: shadcn/ui Field.

## Prove it live

Open `/articles/<id>` on a wide screen: status and date sit in a 22rem column on the right; change the title, and the pinned bar counts one unsaved change.
