# Review Before Sending

> End a multi-step form on a page listing every answer, each with a Change button, with `review`.

Use when the person asks: "let applicants check their answers before sending", "a summary page at the end of the form", "nothing should be sent until they confirm".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
forms:
  - id: 1
    name: grant-application
    title: Grant application
    layout: multi-step
    submitTo: { storeSubmission: true }
    display: { submitLabel: Send application }
    review:
      enabled: true
      title: Check your application
      description: Nothing is sent until you press Send application.
    steps:
      - { id: about, title: About you, fields: [full_name] }
      - { id: project, title: Your project, fields: [category] }
    fields:
      - {
          kind: standalone,
          name: full_name,
          inputType: short-text,
          label: Full name,
          required: true,
        }
      - kind: standalone
        name: category
        label: Category
        inputType: radio
        required: true
        options: [{ value: arts, label: Arts and culture }, { value: science, label: Science }]
```

## Constraints

- Each answer has a Change button that reopens its step; the form is sent from the review page.
- Refused when the config is read: `review` on a single-page or one-question form.
- Without JavaScript the form keeps its steps and is sent from the last one, with no review.
- A refusal from the server reopens the step holding the first refused field.

## Prove it live

Fill both steps of `/forms/grant-application`: a page lists Full name and Category, each with Change, and Send application sends it.
