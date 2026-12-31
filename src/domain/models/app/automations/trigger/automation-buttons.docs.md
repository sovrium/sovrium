# Automation Buttons on Pages

> Put a button on a page that runs a manual automation, waits for it, and shows how it ended.

Use when the person asks: "a Sync now button on the dashboard", "a button that sends the invoice", "let members launch the report from the page", "show a message when it's done".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: send-report
    trigger: { type: manual, label: Send report }
    actions:
      - name: mail
        type: email
        operator: send
        props: { to: owner@riverside.example, subject: 'Monthly report', body: 'Here it is.' }
pages:
  - name: dashboard
    path: /dashboard
    components:
      - type: button
        content: Send the report
        action:
          type: automation
          name: send-report
          await: true # the toast reports how the run ended
          onSuccess: { toast: { message: Report sent } }
          onError: { toast: { message: The report failed } }
```

## Constraints

- A press is answered as the page is served to its reader: its `access` rule, its password once typed, her signing session on a signing page, the forms it holds, the tables she may read or add to, the account lists she may read, a role she holds through an access grant. A declared `requiredRole` and a declared `permissions.trigger` still apply; the implicit `admin` default does not.
- When a button is meant for people who hold a role, declare that role as `requiredRole` on the automation's `manual` trigger.
- Without `await`, `onSuccess` shows as soon as the run is accepted. What the button shows while it works: **Interactions & Auto-Save**.
- Answered as an unknown name, running nothing: an automation that is not manual, that no page names, that is paused or `enabled: false`.
- Runs nothing: a button the page does not draw for the caller. Hidden by `visibility`, on it or on anything around it (a container, a card's footer, a slot); in a table column whose `capability` she lacks; in a list of a table or of accounts she may not read; in a form she is not offered; in a dialog, sheet or drawer nothing on her page opens. A form on a table she may add to and not read is drawn, so its button runs. The `record`, `query`, `declares` and `runtime` gates are not access controls.
- A press with no session runs as a guest: its record steps get only what a signed-out visitor may do, and fail with `Resource not found` past that. A public button that creates records needs `create: all` on the table.
- The automation reads the button's values at `{{trigger.input.*}}` and `{{trigger.data.*}}`.

## Prove it live

Press Send the report: the toast says Report sent once the run ends, and the run history lists one run.
