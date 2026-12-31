# Upgrade to 0.48: refused automations

> The automations, templates, page settings and endpoints Sovrium 0.48 refuses: unsafe starts of suppression and instance steps, browser steps reading secrets, runaway templates, and misplaced values.

Use when the person asks: "my email/suppress step is refused since 0.48", "validate refuses my browser/run goto", "my automation reaches more than 10,000 steps", "my openImport menu row is refused".

## Operation

No operation ships for this yet: edit the config where `sovrium validate` points; the refusal names the fix.

```bash
sovrium validate app.yaml   # with 0.48
```

## Upgrading from 0.47 to 0.48: suppression and instance steps

- **An `email/suppress` or `email/unsuppress` step started, directly or through `automation/call`, by a `manual` trigger whose `requiredRole` is not an admin role, or by a `record` trigger on new rows of a table anyone can add rows to without signing in.** Give the manual trigger an admin `requiredRole` (or none), restrict who may add rows, or start the step from a signed webhook or a schedule.
- **An `email/suppress` or `email/unsuppress` step started, directly or through `automation/call`, by an `auth` trigger on `signUp`, `signIn` or `signOut` while `auth.allowSignUp` is `true`, or by an inbound `email` trigger.** Trigger on `emailVerified` instead, or let the recipient leave through the unsubscribe link every bulk send carries.
- **An automation started by a form or an unsigned webhook that reaches `email/suppress` through `automation/call`**, at any depth. Start the suppressing automation from a signed webhook, a schedule or a record trigger.
- **An `instance` action reached from what an AI client may start** (0.49 removes `aiAccess` and these refusals with it; see **Upgrade to 0.49: aiAccess removed**):
  - an action template or a manual automation with `aiAccess`, directly or through another template or a called automation, whatever `SOVRIUM_HOST_ACTIONS` says: remove `aiAccess` and start the operation from an automation a person or a schedule starts;
  - an automation started by a record event on a table an AI client can write: remove the write from the table's aiAccess, or start the operation from a trigger only your team can fire;
  - an `automation-failure` automation watching a run an AI client can start (naming such an automation, or with no `automations` list while anything is offered to AI clients): watch only automations your team starts, or start from a trigger only your team can fire.

## Upgrading from 0.47 to 0.48: browser steps and templates

- **A `browser/run` step in an action template whose `goto` reads a secret or undeclared variable, or goes to a host outside `allowedHosts`.** The same step in an automation was already refused, and a value an automation passes in `$vars` counts. Declare the variable `secret: false` if it holds no credential, or type the secret with a `fill` step.
- **A `goto` reading `$env` through `lookup`, `[…]` or an `#each` block while any variable is secret.** Name the variable instead: `{{$env.BASE_URL}}`.
- **An automation or action template reaching more than 10,000 steps through its templates and calls.** Reduce how many times a template is used inside another.
- **Action templates that reach each other through `$ref`** warn until 0.51, which refuses them. Remove one of the `$ref` steps.

## Upgrading from 0.47 to 0.48: pages and endpoints

- **An `openImport` action on a dropdown menu row inside a sub-menu (`children`).** Such a row never ran. Move it to the top level of the menu.
- **A form message override `sovrium.form.<key>` that names no engine message, or uses a placeholder its message does not take.** The refusal names the nearest known key.
- **A `system` endpoint with a filled-in value (`$record.<field>`, `$param.<name>`, `:name`) in `/api/`, in its area, or in a query parameter's name.** Place the value inside a path segment after `/api/<area>/` or inside a query value.

## Prove it live

`sovrium validate app.yaml` with 0.48 prints `Valid configuration: <app name>`.
