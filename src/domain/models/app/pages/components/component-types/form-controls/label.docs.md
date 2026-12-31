# Label

> The `label` component: the visible name of one form control, wired to it so a click on the name focuses the control.

Use when the person asks: "put a name above the email box", "clicking the words should put the cursor in the field", "mark the field as required".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: signup
    path: /signup
    components:
      - type: label
        text: Work email # accepts a $t: key
        for: signup-email # the props.id of the control
        required: true # a mark after the text, hidden from screen readers
      - type: input
        inputType: email
        props: { id: signup-email, placeholder: you@company.example }
```

<!-- sovrium:options type:label -->

## Constraints

- A `label` names one control: clicking the words focuses it, and a screen reader announces them as its name. Reference: shadcn/ui Label.
- Refused at validation: a `for` that names no component on the label's own page, naming the label's text and the missing id. Give the control that `props.id`, on the same page.

## Prove it live

On `/signup`, clicking "Work email" puts the cursor in the email box.
