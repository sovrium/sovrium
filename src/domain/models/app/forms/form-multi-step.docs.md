# Multi-Step Forms

> Splitting a form across screens: the three layout modes, step definitions, branching, and the display overrides.

`layout: multi-step` splits a form into steps with Previous and Next buttons. Each step lists the fields it shows.

```yaml
forms:
  - id: 1
    name: onboarding
    title: Set up your workspace
    layout: multi-step
    submitTo: { table: workspaces }
    fields:
      - { kind: standalone, name: workspace_name, inputType: short-text, required: true }
      - { kind: standalone, name: team_size, inputType: number }
      - { kind: standalone, name: use_case, inputType: long-text }
    steps:
      - { id: basics, title: The basics, fields: [workspace_name] }
      - { id: team, title: Your team, fields: [team_size] }
      - { id: goals, title: Your goals, fields: [use_case] }
```

| Mode           | Presents                                                |
| -------------- | ------------------------------------------------------- |
| `single-page`  | Every field on one page. The default; steps are ignored |
| `multi-step`   | Fields grouped into steps with Previous and Next        |
| `one-question` | One field per screen, on the same step model            |

## Step definitions

<!-- sovrium:options FormStepSchema -->

A step's `fields` names fields of the form (a standalone field's `name`, a table field's `column`). Next checks only that step's answers. The server keeps earlier steps' answers until the form is sent, and forgets an unfinished draft 30 minutes after its last step.

## Navigation and branching

A step-level `visibleWhen` takes the step out of the sequence. `goToWhen` jumps to another step: the first matching rule wins, otherwise the next step follows.

<!-- sovrium:options GoToRuleSchema -->

```yaml
steps:
  - id: plan
    title: Choose a plan
    fields: [plan]
    goToWhen:
      - when: { field: plan, operator: eq, value: enterprise }
        goTo: sales
  - id: billing
    title: Payment
    fields: [card_number]
  - id: sales
    title: Talk to sales
    fields: [company, seats]
    visibleWhen: { field: plan, operator: eq, value: enterprise } # off everyone else's path
```

When no visible step follows, the step shows the send button in place of Next.

:::details When a step rule is refused or exposed

- A `goTo` naming a step the form does not have is refused when the config is read.
- Every step's rules reach the browser with the values they compare. Never put a secret in one; gate the form with `access.password` or `access` instead.

:::

## One question at a time

`layout: one-question` shows one field per screen, usually one field per step, with the same branching. A single choice moves on once picked. Every other question waits for Enter or **OK**. A progress bar fills above the questions.

```yaml
forms:
  - id: 2
    name: survey
    title: Quick survey
    layout: one-question
    submitTo: { storeSubmission: true }
    fields:
      - {
          kind: standalone,
          name: nps,
          inputType: rating,
          label: How likely are you to recommend us?,
        }
      - { kind: standalone, name: reason, inputType: long-text, label: What is the main reason? }
    steps:
      - { id: q1, fields: [nps] }
      - { id: q2, fields: [reason] }
```

## Display overrides

`display` changes how the form looks, never what it stores.

```yaml
display:
  submitLabel: Complete registration
  theme: { primaryColor: '#4f46e5', borderRadius: 0.5rem }
```

- `submitLabel` and `pendingLabel` name the submit button, and its text while sending.
- `coverImage` and `logo` draw above the title on every step. The cover is cropped from its centre to a 3:1 frame. `favicon` replaces the tab icon.
- `shuffle` reorders questions within their step, and the options of the fields named, at each visit.
- `welcome` opens the form on a start screen, on a first visit only. `welcome: {}` uses every default.
- `progress` shows a count or a percentage, with a bar. `timeToComplete: '6m'` prints "Takes about 6 minutes" under the title.
- `questionNumbers: true` numbers the questions shown, in the order drawn.

A `section` or a question takes `media`: an `image`, a `video`, an `audio`, a `pdf` or an `embed` of a YouTube or Vimeo video. Nothing loads before it is wanted, and an embed contacts YouTube or Vimeo only when pressed.

<!-- sovrium:options FormDisplaySchema -->

:::details When a display option is refused

- An image, favicon or media address that is not a path on this site or an `https://` address. A `pdf` and a video's `captions` must be files of this site. An `embed` must be a YouTube or Vimeo video page.
- `progress` on a single-page form, and `timeToComplete` beside `availability.timeLimit`.
- A `{{name}}` in a welcome text: nothing is answered yet.
- A `reset` success beside `availability.oneResponsePer`.

An image or file read from another site shows that site the visitor's IP address. Files in the app's public folder tell no one. A form placed with `formRef` draws no cover, logo, favicon or welcome.

:::

## Review before sending

`review` ends a multi-step form on a page listing every answer, each with a **Change** button that reopens its step. The form is sent from there.

```yaml
forms:
  - id: 1
    name: grant-application
    title: Grant application
    layout: multi-step
    submitTo: { table: applications }
    display: { submitLabel: Send application }
    review:
      enabled: true
      title: Check your application
      description: Nothing is sent until you press Send application.
    steps:
      - { id: about, title: About you, fields: [full_name, email] }
      - { id: project, title: Your project, fields: [category, notes] }
    fields:
      - { kind: table-field, column: full_name, label: Full name, required: true }
      - { kind: table-field, column: email, label: Email, required: true }
      - kind: standalone
        name: category
        label: Category
        inputType: radio
        required: true
        options: [{ value: arts, label: Arts and culture }, { value: science, label: Science }]
      - { kind: table-field, column: notes, label: 'Anything else?' }
```

:::details Where the review is not drawn

- `review` on a single-page or one-question form is refused when the config is read.
- Without JavaScript the form keeps its steps and is sent from the last one, with no review.
- A refusal from the server reopens the step holding the first refused field.

:::
