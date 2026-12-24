# Stepper

> The `stepper` component: one task split into ordered steps, each step's body any component.

Use when the person asks: "split sign-up into three steps", "make an onboarding wizard", "let people skip the team step", "show step 2 of 4 while they fill it in".

## Operation

No operation ships for this yet: edit the config below.

## Config

`steps[i]` names the step that shows `children[i]`, so a step's body is any component: a form, a picker, a block.

```yaml
pages:
  - name: onboarding
    path: /onboarding
    components:
      - type: stepper
        steps:
          - { id: account, label: Account }
          - { id: team, label: Invite your team, optional: true } # adds a Skip
          - { id: billing, label: Billing }
        finishLabel: Create workspace # default "Finish"
        children:
          - { type: text, content: Choose your workspace name. }
          - { type: text, content: Add teammates by email. }
          - { type: text, content: Pick a plan for Riverside Studio. }
```

<!-- sovrium:options type:stepper -->

## Constraints

- `linear` is the default: Continue is the only way forward, and a step whose body is a form waits for that form to be valid.
- The last button runs `onFinish`. Its label is `finishLabel`, "Finish" by default.
- The current step is kept in the address as `?step=<id>`, so a reload lands on it and Back walks the steps.
- `orientation: vertical` runs the rail down the side.
- Past five steps, and on a phone, the rail reads "Step 2 of 4" over a progress bar.
- A step whose body a `visibility` rule hides from this reader leaves the rail too.
- Each part carries a `data-slot` you can target: `stepper`, `stepper-list`, `stepper-item`, `stepper-indicator`, `stepper-title`, `stepper-description`, `stepper-separator`, `stepper-content`, `stepper-actions`.

## Prove it live

Open `/onboarding`, click Continue: the address now ends in `?step=team` and a Skip button shows. Reload: the second step is still current.
