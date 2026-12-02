# Overlay Components

> The seven types that float above the page: dialog, alert-dialog, sheet, popover, tooltip, hover-card and toast.

Overlays float above the page. A dialog, alert dialog or sheet is opened by a sibling whose click names the overlay's `props.id`.

```yaml
components:
  - type: button
    props:
      id: confirm-btn
      label: Open
      interactions: { click: { modal: confirm-dialog } } # names the dialog's id
  - type: dialog
    props: { id: confirm-dialog, title: Confirm }
    children:
      - { type: text, content: 'Are you sure?' }
```

An action inside a dialog, alert dialog, sheet or popover closes it with `onSuccess: { close: true }`, after its toast. Only the innermost closes, and a failed request closes nothing. See [Once the action has answered](/en/docs/interactive-components#once-the-action-has-answered).

A reader who sees none of an overlay's triggers gets no overlay in the page. Panels paint `design.colors.popover`, and their dividers `design.colors.border`.

## `dialog`

A modal dialog: focus stays inside it, and Escape or the backdrop closes it. `title` and `description` accept a `$t:` key. `formRef` renders a form from `app.forms[]` in the body, with a Cancel beside its submit. Reference: shadcn/ui Dialog.

```yaml
- type: dialog
  props: { id: invite-dialog }
  title: Invite a teammate
  formRef: invite-member # a form from app.forms[]
  footer: # a band at the foot of the panel
    - { type: button, content: Send later, variant: outline }
  showCloseButton: false # no corner X; Escape and the backdrop still close it
```

A dropdown menu item or a button opens one with `action: { action: openDialog, component: invite-dialog }`. A dialog that some trigger names stays closed until opened, even when that trigger is hidden. A dialog nothing names opens on page load.

While a form or action inside is running, the dialog cannot be closed, so the reader sees the result. Rename its labels with the `sovrium.dialog.close` and `sovrium.dialog.cancel` interface strings.

:::details When a dialog is refused

- `openDialog` must name a `dialog` on the same page. An unknown id is refused at load.
- `type: modal` is refused at startup. Rename it `dialog` and keep the trigger and id.
- `title` written both beside `type` and in `props`: the `props` one wins.

:::

<!-- sovrium:options type:dialog -->

## `alert-dialog`

A confirmation for a destructive action, with confirm and cancel buttons at its foot. Escape cancels; a click outside does not. Reference: shadcn/ui Alert Dialog.

```yaml
- type: alert-dialog
  props: { id: delete-account }
  content: This deletes your account and every record you own.
  confirmLabel: Delete account # defaults Continue and Cancel, in the page language
  confirmText: $session.email # the confirm stays off until this is typed
  size: sm # narrower, stacked and centred
  icon: trash-2
  children:
    - { type: button, content: Delete account, variant: destructive }
```

Use `confirmText` for what cannot be undone, with something the reader knows, such as `$record.name`, not a fixed word.

Its `action` runs on confirm as a button's does. With `await: true`, the dialog stays open and the confirm button shows its `pendingLabel` until the run ends. Then `onSuccess` shows its toast, closes the dialog or opens another page, and a refused or failed run shows `onError`.

```yaml
- type: alert-dialog
  props: { id: confirm-close, title: Close September? }
  confirmLabel: Close the month
  action:
    type: automation
    name: close-books
    await: true
    pendingLabel: Closing the month…
    onSuccess: { navigate: /closed }
    onError: { toast: { variant: error, message: Closing failed } }
```

<!-- sovrium:options type:alert-dialog -->

## `sheet`

A panel that slides in from `drawerSide` (`left`, `right`, `top`, `bottom`), sized by `drawerSize` (`sm` to `full`). Open it with `{ action: openSheet, component: <id> }`. With a `dataSource` it shows one record: see **The Record Sheet**. Reference: shadcn/ui Sheet.

```yaml
- type: sheet
  props: { id: help-sheet }
  title: Keyboard shortcuts
  drawerSide: right
  drawerSize: md
  children:
    - { type: text, content: Press / to search. }
```

`title`, `description`, `footer` and `showCloseButton` work as on a dialog.

## `popover`, `tooltip` and `hover-card`

A `popover` opens on click, a `tooltip` on hover, a `hover-card` on hover with richer content. `floatingSide` (`top`, `right`, `bottom`, `left`) and `floatingAlign` (`start`, `center`, `end`) place them. Reference: shadcn/ui Popover. Reference: shadcn/ui Tooltip. Reference: shadcn/ui Hover Card.

```yaml
- type: hover-card
  openDelay: 300 # milliseconds before it opens
  closeDelay: 150 # and before it closes once the pointer leaves
  floatingSide: bottom
  children:
    - { type: text, content: 'Léa Moreau, Head of research' }
```

<!-- sovrium:options type:popover -->

<!-- sovrium:options type:tooltip -->

<!-- sovrium:options type:hover-card -->

## `toast`

A toast is usually raised by an action's `onSuccess` or `onError`. Placed in the tree, it shows `content` in a `toastVariant` tone: `success`, `error`, `warning`, `info` or `loading`. Reference: shadcn/ui Sonner, which shadcn/ui recommends over its older toast (Reference: shadcn/ui Toast).

```yaml
- type: toast
  content: The import finished with 3 skipped rows.
  toastVariant: warning
  duration: 8000 # milliseconds; without it, it stays
  actionLabel: View report
  actionUrl: /api/imports/latest/ack # posts once, then closes the toast
```

An action's toast lasts 5 seconds. Error toasts, and toasts with a button, stay until closed with their close button or Escape. An `onError` toast with an `actionLabel` and no `actionUrl` offers a Retry that runs the action again.

`design.components.toast` restyles every toast (`parts.root`) or one variant (`variants.error.root`).
