# Label

> The `label` component: the visible name of one form control, wired to it so a click on the name focuses the control.

A `label` names one control: clicking the words focuses it, and a screen reader announces them as its name. `text` accepts a `$t:` key. Reference: shadcn/ui Label.

```yaml
components:
  - type: label
    text: Work email
    for: signup-email # the props.id of the control
    required: true # a mark after the text, hidden from screen readers
  - type: input
    inputType: email
    props:
      id: signup-email
      placeholder: you@company.com
```

:::details When `for` is refused

A `for` that names no component on the label's own page is refused at validation, naming the label's text and the missing id. Give the control that `props.id`, on the same page.

:::

<!-- sovrium:options type:label -->
