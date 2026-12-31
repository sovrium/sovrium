# Business Glossary

Use when the person asks: "we say customers, not clients", "remember that a quiet week means fewer than five jobs", "we never send an invoice on a Sunday", "learn the words we use and what each one means".

`glossary` records the words the business uses (what it calls things, what each word means, what in the app it stands for, the words it never uses) and the rules it states in passing. An assistant reads it to answer in the person's words. Nothing a person using the app sees changes: pages keep their own labels, and no automation or permission reads the glossary.

## Operation

`remember` keeps one word or one rule per call, in the person's words:

```bash
sovrium op remember --json '{"term": "Customer", "meaning": "Someone who has bought from us", "for": "Clients", "avoid": ["client"]}'
sovrium op remember --json '{"rule": "We never send an invoice on a Sunday", "for": "Invoices"}'
```

`for` names what it stands for or is about, in business words (`in`: a detail's kind of thing). The same word again replaces its entry; `"forget": true` removes one.

## Config

```yaml
tables:
  - { id: 1, name: clients, fields: [{ id: 1, name: company, type: single-line-text }] }
  - { id: 2, name: bookings, fields: [{ id: 1, name: title, type: single-line-text }] }
glossary:
  - term: Customer
    meaning: Someone who has bought from us at least once
    table: clients # the stored name, never a label: a rename never breaks it
    avoid: [client]
  - term: Job
    meaning: A booking of three hours or more
    table: bookings
  - term: Quiet week # a word that stands for nothing in the app: a meaning alone
    meaning: A week with fewer than five jobs, when we chase unpaid invoices
  - rule: We never send a reminder on a Sunday # a rule, about one kind of thing
    table: bookings
  - rule: A quote is valid for thirty days # a rule about nothing in particular
```

<!-- sovrium:options GlossaryTermSchema -->

A rule entry:

<!-- sovrium:options GlossaryRuleSchema -->

## Constraints

- An entry is a word (`term`) or a rule (`rule`), never both: an entry holding both is refused, naming the word. Write the rule as an entry of its own.
- A rule: 1 to 280 characters, about at most one thing (`table`, `field`, `page` or `role`), or about nothing in particular.
- An entry stands for at most one thing: a table, a table and one of its fields, a page or form by its `name`, or a role.
- `term` and each `avoid` word: 1 to 60 characters. `meaning`: at most 280. `avoid`: 1 to 10 words.
- To change what the app shows, rename the label instead; the glossary never relabels a page.
- Refused: a word standing for, or a rule about, a table, field, page, form or role the app does not have. The message names the nearest name; write that stored name.
- Refused: `field` without `table`. Add the table the field belongs to.
- Refused: an entry standing for two things, such as `table` and `page`. Keep one; add a second entry for the other.
- `remember` refuses a call holding both `term` and `rule`, or neither (invalid-arguments), and a `forget` of a word or rule the glossary does not hold (not-found, offering the words it holds). It never writes the decisions register.
- Refused: the same term twice, letter case and singular or plural ignored. Merge them into one entry.
- Refused: an `avoid` word that is another entry's term. Remove it from `avoid`.
- Refused: an entry with no meaning, nothing it stands for and no `avoid`. Say what the word means.
- Refused: a `role` in an app nobody signs in to, which has no roles.

## Prove it live

`sovrium op remember --json '{"term":"Job","meaning":"A booking of three hours or more","for":"Bookings"}'` answers `done`, its summary opening "Remembered Job". `sovrium op where_is --json '{"query":"jobs"}'` answers the bookings and their page, saying "Job" and its meaning; `sovrium op rename_label --json '{"from":"jobs","to":"Missions"}'` renames the bookings.

Read the glossary alone, as an assistant does: the MCP `config_read` tool with `path: glossary` answers every entry and nothing else of the app.
