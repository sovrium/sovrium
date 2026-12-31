# Toasts

> Short messages in a corner of the screen, raised by an action or placed with a `toast` component, with a tone, a title and a button.

Use when the person asks: "show Saved after the form is sent", "keep the error message until I close it", "add a View report button to the message", "show a warning that the import skipped rows".

## Operation

No operation ships for this yet: edit the config below.

## Config

Placed in the tree, it shows `content` in a `toastVariant` tone: `success`, `error`, `warning`, `info` or `loading`. Reference: shadcn/ui Sonner, which shadcn/ui recommends over its older toast (Reference: shadcn/ui Toast).

```yaml
pages:
  - name: imports
    path: /imports
    components:
      - type: toast
        title: Import finished.
        content: The import finished with 3 skipped rows.
        toastVariant: warning
        duration: 8000 # milliseconds; without it, it stays
        actionLabel: View report
        actionUrl: /api/imports/latest/ack # posts once, then closes the toast
design:
  components:
    toast: { variants: { error: { root: border-destructive } } }
```

## Constraints on timing

- An action's toast lasts 5 seconds.
- Error toasts, and toasts with a button, stay until closed with their close button or Escape.
- An `onError` toast with an `actionLabel` and no `actionUrl` offers a Retry that runs the action again.

## Constraints on content and style

- `title` is drawn first, in bold, on a line of its own before the message, and a `$t:` key in it is translated.
- An action's `toast` object takes a `title` too, and shows it however the toast is raised: a form, a button, a table's row action, a drawer.
- A toast in a `success`, `error`, `warning` or `info` tone shows that tone's icon before its text; screen readers skip the icon.
- `design.components.toast` restyles every toast (`parts.root`) or one variant (`variants.error.root`).
- The `icon`, `title` and `description` parts style the icon, the title and the message of every toast; hide the `icon` part to draw no icon.

## Prove it live

Open `/imports`: the warning toast shows "Import finished." in bold over its message, with a View report button. It stays until you close it.
