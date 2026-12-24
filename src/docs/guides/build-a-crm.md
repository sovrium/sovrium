# Build a CRM with Sovrium

> Stand up a working CRM in minutes: scaffold from the `airtable-alternative` template, whose demo is a small company's accounts and deal pipeline, or start from a minimal two-table contacts-and-deals config you can grow.

Use when the person asks: "I need a CRM for my clients and deals", "track my sales pipeline", "a board of my deals by stage", "a simple contact list for my company".

## Operation

`add_entities` creates the contacts and the deals, linked; `add_page` shows the deals as a board with a column per stage:

```bash
sovrium op add_entities --json '{"entities": [{"name": "Contacts", "fields": [{"name": "Full name", "kind": "text", "required": true}, {"name": "Email", "kind": "email"}, {"name": "Company", "kind": "text"}]}, {"name": "Deals", "fields": [{"name": "Title", "kind": "text", "required": true}, {"name": "Stage", "kind": "choice", "choices": ["Lead", "Qualified", "Won", "Lost"]}, {"name": "Contact", "kind": "link", "linksTo": "Contacts"}]}]}'
sovrium op add_page --json '{"pattern": "board", "entity": "Deals", "by": "Stage"}'
```

Then `set_access` says who may see or change the deals, and `add_automation` sends a follow-up when a deal changes stage.

## Config

The same two tables, written by hand:

```yaml
name: crm
tables:
  - id: 1
    name: contacts
    fields:
      - { id: 1, name: full_name, type: single-line-text, required: true }
      - { id: 2, name: email, type: email }
      - { id: 3, name: company, type: single-line-text }
  - id: 2
    name: deals
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
      - { id: 2, name: stage, type: single-select, options: [lead, qualified, won, lost] }
      - { id: 3, name: notes, type: long-text }
```

Keep the `id` each field has, and give a new field the next unused number. Without ids, a field's id is its position: inserting a field above another shifts every id after it, and the next migration reads that as a rename. Sovrium warns at validation.

## Or scaffold the template

```bash
sovrium init crm --template airtable-alternative
cd crm
SOVRIUM_SEED_PASSWORD=choose-a-password sovrium seed app.yaml
sovrium start app.yaml
```

The demo is a wholesale bakery's sales work: companies, contacts, deals, tasks, posts and inquiries. Sign in at `/sign-in` as `camille.renaud@fernhill.example` (admin) with the password you chose.

- **Overview** (`/`): the open pipeline by stage and the tasks due.
- **All companies** (`/companies`) and **All contacts** (`/contacts`): a grid each, with saved views.
- **All deals** (`/deals`), **Deals board** (`/deals/board`) and **Close dates** (`/deals/calendar`): drag a card to another stage to change the deal.
- **All tasks** (`/tasks`): the follow-ups, each linked to its deal.

Add `--no-demo` to scaffold without the demo data. `sovrium init crm --from airtable:<baseId>` imports your own base into the same template (**Migrate from Airtable to Sovrium**). Without `--template`, `sovrium init crm` scaffolds an empty app named `crm`.

## Prove it live

After the operations, `add_page` answers `showMe: /deals-board`: the board opens there, signed in, once the app restarts. With the minimal config running, `http://localhost:3000/api/tables/contacts/records` and `/api/tables/deals/records` answer. In the template, sign in and open **All contacts**.

## Next

- **Templates & Examples**: every `sovrium init` template.
- **Relational Fields**: link deals to contacts and companies.
- **Pages Overview**: add a pipeline board and record views.
