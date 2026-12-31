# Changing the App in Business Terms

> Eleven typed operations change an app from what the person says, one change per call, through the same guards as any config write.

Use when the person asks: "keep track of my clients and their invoices", "add a due date to invoices", "only managers should see salaries", "call clients customers", "we never invoice on a Sunday".

## Operation

```bash
sovrium op add_field --json '{"entity": "invoice", "name": "Due date", "kind": "date"}'
sovrium op --list   # each operation's full argument schema
```

Over `sovrium mcp` (`MCP_CONFIG_WRITE=1`, a named project) they are tools named `<app>_<operation>`. These are the operations `sovrium op --list` prints, and no others:

- `add_entities`, `entities: [{ name, fields }]`: adds kinds of thing with their details.
- `add_field`, `entity` and one detail: adds a detail to every record.
- `set_access`, `entity`, `can`, `who`, `roles`, `field`?, `if`?: who may see, add, change, delete.
- `add_page`, `pattern`, `entity`, `title`, `who`, `by`, `if`?, `page`?: adds a list, board, calendar or form.
- `rename_label`, `from`, `to`, `in`?: changes a word in every label that says it, in its language; stored names and data stay.
- `where_is`, `query`: finds a kind of thing (listing its details), detail, page or choice by any word the app shows, in each of its languages; read-only.
- `add_automation`: emails someone or sets a detail by itself; see **Automations and Figures in Business Terms**.
- `add_summary`: a figure or a chart of records on a page; same article.
- `change`, `thing`, `in`?, `setting`, `value`?: sets one setting of a detail, page, automation or the app; see **Changing and Removing What the App Has**.
- `remove`, `thing`, `in`?: takes out a detail, kind of thing, page, form or automation; same article.
- `remember`, `term` or `rule`, `meaning`, `for`, `in`, `avoid`, `forget`: keeps a word or a rule in the glossary.

## Config

`add_field` above writes this into the YAML, comments kept:

```yaml
tables:
  - name: invoices
    fields:
      - { id: 1, name: number, type: single-line-text }
      - { id: 1734502817, name: due_date, label: Due date, type: date }
```

## Constraints

- A detail is `name`, `kind`, `required`, `choices` (a choice's options), `linksTo` (a link's target); `?` marks an optional argument.
- `add_field` also takes `unique`: a new detail is added, then made unique as `change` makes it.
- `kind` is one of: text, long-text, rich-text, number, money, percent, rating, date, date-and-time, time, duration, yes-no, choice, choices, status, email, phone, web-address, person, link, file, files, added-on, added-by, changed-on, number-in-order.
- `who` is anyone, signed-in, or roles. `if` is one to three conditions, as in `add_automation`.
- What is added gets a large `id` and starts empty. When the app's database, or a version of the file kept in `sovrium history`, holds that name, the stored name becomes `due_date_2`; the label stays what was said. Keep both as written.
- Taking a detail out by hand? Give what replaces it a name and an `id` no detail of its table ever had.
- A detail added to an existing kind of thing is optional; ask for required once every record has one.
- A money detail takes the app's currency, else EUR.
- A board needs a choice detail, a calendar a date detail: add it first.
- Every write passes `_config_write_file`'s guards. Nothing undoes one: correct it with another.
- YAML is edited in place, comments kept, in any layout: one line, brackets, quoted keys. Only the place that changes is opened, one entry per line.
- An app in several files: each part is written in the file that holds it, all files or none.
- Refused, named: a file outside the project, behind a link out of it or shared; a part other pages share, changed for one page.
- A new detail joins each list, record sheet and form naming details one by one; one Sovrium fills, such as `created_at` or a number in order, joins no form. With sign-in, a form anyone opens, or a page anyone opens over records anyone reads, is left alone. The answer names them.
- An app in JSON or TypeScript is refused (not-allowed-here).
- Never offered over HTTP.
- What each answer means: **Edit Operation Answers**. The rules on names, details and sign-in: **Edit Operation Rules**.

## Prove it live

`sovrium op where_is --json '{"query": "due date"}'` answers `found`: "Due date is a detail of Invoices.", with each place's page as `showMe` once it has one. Under `sovrium start --watch`, `add_field` answers `"live": true` and the form shows the new detail.
