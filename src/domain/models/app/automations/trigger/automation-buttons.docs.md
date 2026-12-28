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
        props: { to: owner@riverside.studio, subject: 'Monthly report', body: 'Here it is.' }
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

- The press runs under the page's `access` rule. A declared `requiredRole` still applies; the implicit `admin` default does not.
- When a button is meant for people who hold a role, declare that role as `requiredRole` on the automation's `manual` trigger.
- Without `await`, `onSuccess` shows as soon as the run is accepted. What the button shows while it works: **Interactions & Auto-Save**.
- Answered as an unknown name, running nothing: an automation that is not manual, that no page names, that is paused or `enabled: false`.
- Runs nothing: a button hidden from the caller by `visibility` (on it or a container). The `record`, `query`, `declares` and `runtime` gates are not access controls.
- A press with no session runs as a guest: its record steps get only what a signed-out visitor may do, and fail with `Resource not found` past that. A public button that creates records needs `create: all` on the table.
- The automation reads the button's values at `{{trigger.input.*}}` and `{{trigger.data.*}}`.

## Prove it live

Press Send the report: the toast says Report sent once the run ends, and the run history lists one run.
