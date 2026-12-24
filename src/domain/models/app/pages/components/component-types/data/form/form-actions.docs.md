# Deleting a Record or Running an Automation from a Form

> A `form` whose `action` runs an automation sends its fields as the run's input; deleting the record a page shows returns the reader where she came from, with Undo; and what every form does before the page's script has run.

Use when the person asks: "a form that starts the quote automation with what I type", "after deleting, take me back to the list", "let me undo a delete", "does the form work without JavaScript".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: quotes
    fields: [{ id: 1, name: client, type: single-line-text }]
automations:
  - name: draft-quote
    trigger: { type: manual }
    actions: [{ name: list, type: record, operator: list, props: { table: quotes } }]
pages:
  - name: new-quote
    path: /quotes/new
    components:
      - type: form # no dataSource: it draws each field that declares a control
        action: { type: automation, name: draft-quote }
        fields:
          - { field: client, control: text, label: Client name }
          - { field: amount, control: number, label: Amount }
```

## Constraints on automation forms

- The fields are sent as the run's input. The form needs no `dataSource`, and draws each field that declares a `control`.
- What the run's answer does next (`await`, `onSuccess`, `onError`, the pending label): **Actions & Responses**.

## Constraints on deleting

- Deleting the record a page shows returns the reader to the page she came from, else the parent path, else home.
- A « Deleted. » notice offers **Undo** until it is closed. Alt+T (Option+T on macOS) moves the focus to it.
- A `permanent` or `purge` delete offers no Undo.
- A confirmation the delete declares is still asked first.

## Constraints before the page's script has run

- Every form posts with `POST`, so values never land in the address.
- An edit form and a `forms[]` form work without the page's script. A toast declared on success shows once on return.
- Without the script, an unticked box on an edit form saves as false. A post that leaves out a checkbox column leaves it unchanged.
- A checkbox marked `readOnly` cannot be changed, with or without a script.
- An `endpoint` form, a sign-in or sign-up form, and an automation form keep their submit disabled until the script is ready.

## Prove it live

Fill in `/quotes/new` and send: the console's automation runs list one new `draft-quote` run whose input holds `client` and `amount`.
