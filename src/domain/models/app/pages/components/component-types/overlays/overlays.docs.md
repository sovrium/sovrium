# Overlay Components

> Dialogs and side panels that float above the page: `dialog`, with a form or any content, and `sheet`, a panel that slides in from an edge.

Use when the person asks: "open the invite form in a popup", "show a dialog when I click the button", "add a panel that slides in from the right", "close the popup after saving".

## Operation

No operation ships for this yet: edit the config below.

## Config

A sibling opens an overlay by naming its `props.id`. Reference: shadcn/ui Dialog. Reference: shadcn/ui Sheet.

```yaml
forms:
  - id: 1
    name: invite-member
    title: Invite a teammate
    submitTo: { storeSubmission: true }
    fields: [{ kind: standalone, name: email, inputType: email, required: true }]
pages:
  - name: team
    path: /team
    components:
      - { type: button, content: Invite, action: { action: openDialog, component: invite-dialog } }
      - type: dialog
        props: { id: invite-dialog }
        title: Invite a teammate
        formRef: invite-member # a form from app.forms[], with a Cancel beside its submit
        footer: [{ type: button, content: Send later, variant: outline }] # a band at the foot
        showCloseButton: false # no corner X; Escape and the backdrop still close it
      - { type: button, content: Shortcuts, action: { action: openSheet, component: help-sheet } }
      - type: sheet
        props: { id: help-sheet }
        title: Keyboard shortcuts
        drawerSide: right # left, right, top, bottom
        drawerSize: md # sm to full
        children: [{ type: text, content: Press / to search. }]
```

<!-- sovrium:options type:dialog -->

## Constraints on opening and closing

- A button, a dropdown menu item or an `interactions.click.modal` naming the id opens a dialog. A dialog that some trigger names stays closed until opened, even when that trigger is hidden. A dialog nothing names opens on page load.
- Focus stays inside a dialog, and Escape or the backdrop closes it.
- An action inside a dialog, alert dialog, sheet or popover closes it with `onSuccess: { close: true }`, after its toast. Only the innermost closes, and a failed request closes nothing (**After a Button's Action Answers**).
- While a form or action inside is running, the dialog cannot be closed, so the reader sees the result.
- A reader who sees none of an overlay's triggers gets no overlay in the page.
- Refused at load: an `openDialog` naming an unknown id. It must name a `dialog` on the same page.

## Constraints on content

- `title` and `description` accept a `$t:` key. `title` written both beside `type` and in `props`: the `props` one wins.
- Rename its labels with the `sovrium.dialog.close` and `sovrium.dialog.cancel` interface strings.
- Refused at startup: `type: modal`. Rename it `dialog` and keep the trigger and id.
- A `sheet` takes `title`, `description`, `footer` and `showCloseButton` as a dialog does. With a `dataSource` it shows one record: **The Record Sheet**.
- Panels paint `design.colors.popover`, and their dividers `design.colors.border`.
- Confirmations, popovers and toasts have their own pages: **Confirmation Dialogs**, **Popovers, Tooltips and Hover Cards**, **Toasts**.

## Prove it live

Open `/team` and click Invite: the dialog shows the invite form and no corner X. Press Escape: it closes.
