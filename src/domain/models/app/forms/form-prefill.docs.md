# Form Prefill

> Seeding fields at render time from the URL query string, the signed-in user, or a literal, declared once in a map.

`prefill` maps field names to the value they start with: a query-string parameter, the signed-in user, the time, or a literal.

```yaml
forms:
  - id: 1
    name: lead-capture
    title: Request a demo
    submitTo: { table: leads }
    prefill:
      utm_source: $query.utm_source
      utm_campaign: $query.utm_campaign
      plan: Starter # a literal the visitor can overwrite
    fields:
      - { kind: table-field, column: email, required: true }
      - { kind: standalone, name: plan, inputType: short-text }
      - { kind: standalone, name: utm_source, inputType: short-text, hidden: true }
      - { kind: standalone, name: utm_campaign, inputType: short-text, hidden: true }
```

| Source                  | Resolves to                                                   | When it cannot resolve                 |
| ----------------------- | ------------------------------------------------------------- | -------------------------------------- |
| `$query.<name>`         | The named query-string parameter of the rendering request     | Entry dropped; the field renders empty |
| `$user.<prop>`          | A property of the signed-in user, such as `$user.email`       | Entry dropped; the field renders empty |
| `$now`                  | The date and time the form was rendered                       | Always resolves                        |
| String, number, boolean | Itself, verbatim: a plain default the submitter can overwrite | Always resolves                        |

On a multi-step form every step starts from the same map. An answer the visitor already gave wins over the prefill.

:::details When a reference fills nothing

- `$user` fills only when the request is signed in. On a public form the field stays empty, with no error. A `defaultValue` naming `$user` on a public form is refused instead; move it here or require a sign-in.
- `$parent` and `$record` do not resolve in this map: they render their own characters. Use the page's `inlinePrefill` (below).

:::

## Attribution in hidden fields

A prefill on a hidden field carries the campaign into the record without showing it.

```yaml
prefill:
  campaign: $query.ref
fields:
  - { kind: table-field, column: email, required: true }
  - { kind: table-field, column: campaign, hidden: true } # ?ref=partner-x stores partner-x
```

A `defaultValue` on the same field is stored when the parameter is absent.

:::details What a hidden field accepts on submit

- A hidden field with a `defaultValue` keeps only a value a page could have rendered into it: its default, the form's `prefill`, or the `inlinePrefill` of a page that embeds it and admits the submitter. Anything else stores the `defaultValue`.
- A field fed by `$query.<name>` keeps whatever is sent, since the visitor writes the URL. When a value must not be the visitor's choice, fill it from a literal, the session or a record page.
- A hidden `relationship` or `user` field is stricter: any other value is refused as a record that does not exist, and nothing is stored. An empty value stores no link.
- A field that lists its `options` refuses, at load, a literal prefill the list does not offer. A reference is checked at submit.

:::

## Prefill from a record page

On a page showing one record, the form control's `inlinePrefill` reads that record with `$parent.<field>` or `$record.<field>`. It works for a form placed with `formRef`, on the page, in a tab panel or in a dialog.

```yaml
forms:
  - id: 1
    name: log-interaction
    title: Log an interaction
    submitTo: { table: interactions }
    fields:
      - { kind: table-field, column: summary }
      - { kind: table-field, column: person }
pages:
  - name: person-detail
    path: /people/:id
    dataSource: { table: people, mode: single, param: id }
    components:
      - type: button
        content: New interaction
        props:
          interactions: { click: { modal: log-interaction } }
      - type: dialog
        props: { id: log-interaction, title: Log an interaction }
        children:
          - type: form
            formRef: log-interaction
            inlinePrefill:
              prefill: { person: $parent.id }
              lockPrefill: true # hidden on this page
```

The inline map also takes `$now` and `$user.<prop>`. It overrides only the keys it names; every other field keeps its default.

:::details When a page prefill is not enough

- `lockPrefill` hides the fields on this page only. The same form on its own page shows them. To hold a link to the value the server fills in, declare the field `hidden: true` on the form.
- A page form declared in place takes no `inlinePrefill`. Place a declared form with `formRef`.
- A page left open after the submitter lost access to its record no longer files under it.

:::

## Dates and times

A `datetime` field starts at its value's wall-clock reading in the field's `timeZone`, else the app's. A reading the visitor types is stored as the instant it means in that zone: 09:00 typed in Paris on 4 November is stored as `08:00Z`.

:::details Edge cases of dates and times

- A zone of `local`, or an impossible reading such as 30 February, is stored as typed.
- The offset is the one in force at that instant, so a November meeting reads 10:00 in Paris even when opened in summer.
- Automations receive an ISO instant ending in `Z`. A `date` column receives the day alone, and `$now` fills it with today's date.

:::

## Start on a related record

`lookup` starts a relationship field on a row named by what it is, not by an id that changes between environments.

```yaml
fields:
  - kind: table-field
    column: product
    defaultValue:
      lookup:
        table: products
        where: { field: name, operator: eq, value: Temps }
```

The row is found each time the form is served. The first match (lowest id) is chosen; no match leaves the field empty.

:::details When a lookup is refused

- `table` must be the table the column points at, and the column must be a relationship. Otherwise the config is refused.
- Only a row the visitor may be offered is found.

:::

## Autofill hints

An email, phone or link field carries the browser's matching autofill hint. `autocomplete` names another, and `off` turns it off for one field.

```yaml
fields:
  - { kind: standalone, name: first_name, inputType: short-text, autocomplete: given-name }
  - { kind: standalone, name: colleague_email, inputType: email, autocomplete: 'off' }
```

A value outside the HTML standard's autofill details is refused at load. A `password` control gets no hint unless you name `current-password` or `new-password`.

## A signed-in respondent's own data

`prefetch.record` fills a signed-in respondent's form from her own row, matched by a column (`match: { email: $user.email }`). `prefetch.earlierSubmission` lists her earlier submissions, newest first, to start from one.

:::details Limits of prefetch

- Both need a form that only signed-in accounts open, and neither works on a form placed with `formRef`.
- A write-only, masked or restricted column, or a formula reading one, is refused at load.
- The row is read with her rights. No single match (none, or several) leaves the questions empty, silently.
- Sending files a new submission; the source row or submission is never changed. Files and signatures are not carried over.
- `earlierSubmission` lists at most `limit` (5 by default), named by `labelField`. A resumed draft or an edit link wins over both.
- The page carrying her values is served `private, no-store`, so no shared cache keeps it.

:::

## Prefill or `defaultValue`

| Reach for      | When                                                                                           |
| -------------- | ---------------------------------------------------------------------------------------------- |
| `prefill`      | Attribution and session seeding: the wiring is a concern of the form and reads better together |
| `defaultValue` | A value that is part of the field's own definition, such as a starting quantity                |
