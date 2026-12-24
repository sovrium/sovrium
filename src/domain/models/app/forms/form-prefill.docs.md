# Form Prefill

> Seeding fields at render time from the URL query string, the signed-in user, or a literal, declared once in a map.

Use when the person asks: "record which campaign the lead came from", "fill in the user's email for them", "start the plan field on Starter", "keep utm_source without showing it".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: leads
    fields:
      - { id: 1, name: email, type: email }
      - { id: 2, name: campaign, type: single-line-text }
forms:
  - id: 1
    name: lead-capture
    title: Request a demo
    submitTo: { table: leads }
    prefill:
      campaign: $query.ref # ?ref=partner-x stores partner-x
      plan: Starter # a literal the visitor can overwrite
    fields:
      - { kind: table-field, column: email, required: true }
      - { kind: table-field, column: campaign, hidden: true, defaultValue: direct } # stored when ref is absent
      - { kind: standalone, name: plan, inputType: short-text }
```

## Constraints

- Sources: `$query.<name>` (a query parameter), `$user.<prop>` (the signed-in user), `$now` (render time), or a literal. An unresolved `$query` or `$user` entry is dropped and the field renders empty.
- On a multi-step form every step starts from the same map; an answer already given wins.
- `$user` fills only when signed in; on a public form the field stays empty, with no error. A `defaultValue` naming `$user` on a public form is refused instead.
- `$parent` and `$record` do not resolve here (they render their own characters): use the page's `inlinePrefill` (**Prefill from a Record or a Mailed Link**).
- `prefill` suits attribution and session seeding; `defaultValue` suits a value that is part of the field, such as a starting quantity.

## Constraints on hidden fields

- A hidden field with a `defaultValue` keeps only a value a page could have rendered into it (its default, `prefill`, or the `inlinePrefill` of a page admitting the submitter); anything else stores the `defaultValue`.
- A field fed by `$query` or `$param` keeps whatever is sent, since the visitor writes the URL. When the value must not be her choice, fill it from a literal, the session or a record page.
- A hidden `relationship` or `user` field refuses any other value as a record that does not exist; nothing is stored. An empty value stores no link. A hidden link accepts only a record the submitter may read.
- A hidden `user` field from `$query` or `$param` accepts any account of the app; an id naming no account is refused.
- Refused at load: a literal prefill the field's `options` do not offer. A reference is checked at submit.
- Dates, lookups and autofill: **Form Dates, Lookups & Autofill**. Her own row: **Prefetching a Respondent's Data**.

## Prove it live

Open `/forms/lead-capture?ref=partner-x` and submit: the new lead's `campaign` is partner-x.
