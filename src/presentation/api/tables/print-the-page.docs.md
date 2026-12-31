# Printing the Page

> A button that prints the page as the reader sees it, charts included, or saves it as a PDF, and components shown only on paper or only on screen.

Use when the person asks: "a Download PDF button on the dashboard", "print this report page with its charts", "hide the menu when printing", "show a footer only on paper".

## Operation

No operation ships for this yet: give a button the `{ type: print }` action. It takes `paper`, `orientation` and `margins` (a4, letter, legal, a3, a5; portrait or landscape; normal, narrow or wide); left out, the dialog's choices apply. The print dialog's Save as PDF downloads it.

## Config

```yaml
pages:
  - name: report
    path: /report
    components:
      - type: button
        content: Download PDF
        action: { type: print, orientation: landscape }
      - type: text
        content: Printed from the monthly report.
        visibility: { media: print } # on paper only; screen shows it on screen only
```

## Constraints

- On paper, navigation, buttons, toasts and dialogs are left off, and charts keep their colours.
- A table or list prints only the page of rows it shows. To print every row of a view, use `openPrint` (**Printing Records**).
- The button waits for charts to finish drawing. After ten seconds still loading, nothing prints and the reader sees "Some parts of the page are still loading. Try again in a moment." (rename under `sovrium.print.notReady`). Ctrl+P does not wait.
- It runs on a button and on a top-level row of a `dropdown-menu` or `context-menu`. Anywhere else, such as a table action column, a row click or a sub-menu, the config is refused at load.
- `visibility: { media: print }` shows a component on paper only, `visibility: { media: screen }` on screen only. `media` does not grant access: a component hidden from a reader on screen stays hidden on paper.

## Prove it live

On `/report`, the button opens the print dialog in landscape; its preview shows the footer text, which the screen does not.
