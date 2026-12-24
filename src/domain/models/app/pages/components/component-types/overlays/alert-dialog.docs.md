# Confirmation Dialogs

> The `alert-dialog` component: a confirmation before a destructive action, with an optional typed check and the run it starts.

Use when the person asks: "ask before deleting the account", "make them type their email to confirm", "confirm before closing the month", "keep the dialog open while it runs".

## Operation

No operation ships for this yet: edit the config below.

## Config

Reference: shadcn/ui Alert Dialog.

```yaml
pages:
  - name: settings
    path: /settings
    components:
      - type: alert-dialog
        props: { id: delete-account }
        content: This deletes your account and every record you own.
        confirmLabel: Delete account # defaults Continue and Cancel, in the page language
        confirmText: $session.email # the confirm stays off until this is typed
        size: sm # narrower, stacked and centred
        icon: trash-2
        children: [{ type: button, content: Delete account, variant: destructive }]
      - type: alert-dialog
        props: { id: confirm-close, title: Close September? }
        confirmLabel: Close the month
        children: [{ type: button, content: Close September }]
        action:
          type: automation
          name: close-books
          await: true
          pendingLabel: Closing the month…
          onSuccess: { navigate: /closed }
          onError: { toast: { variant: error, message: Closing failed } }
```

<!-- sovrium:options type:alert-dialog -->

## Constraints

- Confirm and cancel buttons sit at its foot. Escape cancels; a click outside does not.
- Use `confirmText` for what cannot be undone, with something the reader knows, such as `$record.name`, not a fixed word.
- Its `action` runs on confirm as a button's does.
- With `await: true`, the dialog stays open and the confirm button shows its `pendingLabel` until the run ends. Then `onSuccess` shows its toast, closes the dialog or opens another page, and a refused or failed run shows `onError`.

## Prove it live

Open `/settings` and click Delete account: the confirm button stays off until you type your own email.
