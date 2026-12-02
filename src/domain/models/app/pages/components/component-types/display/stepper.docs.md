# Stepper

> The `stepper` component: one task split into ordered steps, each step's body any component.

A `stepper` splits one task into ordered steps. `steps[i]` names the step that shows `children[i]`, so a step's body is any component: a form, a picker, a block.

```yaml
components:
  - type: stepper
    steps:
      - { id: account, label: Account }
      - { id: team, label: Invite your team, optional: true } # adds a Skip
      - { id: billing, label: Billing }
    finishLabel: Create workspace # default "Finish"
    children:
      - { type: form, props: { id: account-form } }
      - { type: text, content: Add teammates by email. }
      - { type: form, props: { id: billing-form } }
```

With `linear` (the default), Continue is the only way forward, and a step whose body is a form waits for that form to be valid. The last button runs `onFinish`.

The current step is kept in the address as `?step=<id>`, so a reload lands on it and Back walks the steps. `orientation: vertical` runs the rail down the side. Past five steps, and on a phone, it reads "Step 2 of 4" over a progress bar.

A step whose body a `visibility` rule hides from this reader leaves the rail too.

Each part carries a `data-slot` you can target: `stepper`, `stepper-list`, `stepper-item`, `stepper-indicator`, `stepper-title`, `stepper-description`, `stepper-separator`, `stepper-content`, `stepper-actions`.

<!-- sovrium:options type:stepper -->
