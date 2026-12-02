# Laying Out a Form

> Sections, labels beside their controls, a save bar that stays in view, a main column with an aside, styling by part, and a composer under a conversation.

A long edit form reads better in titled `sections`. Each has a `title`, an optional `description` and its `fields`. Sections only arrange: every field is still submitted. Reference: shadcn/ui Field.

```yaml
- type: form
  dataSource: { table: clients, mode: single }
  action: { type: crud, operation: update, table: clients }
  sections:
    - title: Identity
      fields: [company_name, siret]
    - title: Billing
      description: Where invoices are sent.
      fields: [billing_email, billing_address]
```

A field left out of every section is drawn after the last one. For steps or fields shown on a condition, declare the form in `forms[]` and use its `fieldGroups`.

:::details When sections are refused

- A name the form does not draw, or one listed in two sections, is refused when the config loads.

:::

## Labels beside their controls

`labelPlacement: side` puts each label on the left and its control on the right, like a settings page. Below `md` the form stacks again.

## A save bar that stays in view

`stickyActions: true` pins the save bar to the bottom of the screen. It counts unsaved changes, offers **Discard**, and asks before the reader leaves with changes unsaved.

## A main column and an aside

`layout: main-aside` puts the fields whose `region` is `aside`, and the submit button, in a narrow column beside the rest from `lg` up. `asideWidth` sets that column (20rem by default). `showHeader: false` drops the form's own title.

```yaml
- type: form
  dataSource: { table: articles, mode: single }
  action: { type: crud, operation: update, table: articles }
  layout: main-aside
  asideWidth: 22rem
  stickyActions: true # the submit moves into the pinned bar
  fields:
    - { field: title }
    - { field: body }
    - { field: status, region: aside }
    - { field: published_at, region: aside }
```

## Styling a form by part

`classes.parts` styles `title`, `description`, `body`, `label`, `input`, `submit`, `error` and `summary`. `root` lands on the element carrying `data-component-type`.

```yaml
- type: form
  formRef: contact
  classes: { parts: { body: 'grid grid-cols-2 gap-4', submit: 'col-span-full' } } # two by two
```

:::details Where `props.className` lands

- On a page form, it lands on the `<form>`, so the form can be its own grid.
- On a `formRef` form, it lands on the element holding the title. Lay out the `<form>` through `classes.parts.body`.
- An embedded form fills its container. Add `w-fit` or `max-w-md` for a narrower one.
- With two forms on a page, each control id starts with the form's name, as in `form-contact-field-email`.

:::

## A composer under a conversation

`presentation: composer` draws a `formRef` form as a message box: Enter sends, Shift+Enter adds a line, other fields sit behind an attach button. `appendTo` names a `message-scroller` that shows the message at once.

```yaml
components:
  - type: form
    formRef: new-message
    presentation: composer
    appendTo: channel-feed
    inlinePrefill:
      prefill: { channel: $parent.id }
      lockPrefill: true
    gif: { connection: giphy, field: gif }
```

`gif` adds a GIF search through the named connection (`sovrium library add connection/giphy` installs one). The server fetches and serves each GIF, so readers' browsers never contact the provider.

:::details When a message or a GIF fails

- A refused message is withdrawn, and the error shows in the composer with the text kept.
- A failed GIF search shows an error and posts nothing.

:::
