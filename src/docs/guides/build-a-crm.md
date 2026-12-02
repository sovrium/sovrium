# Build a CRM with Sovrium

> Stand up a working CRM in minutes: scaffold from the `airtable` template, whose demo is a small company's accounts and deal pipeline, or start from a minimal two-table contacts-and-deals config you can grow.

Scaffold the `airtable` template for a working CRM with demo data, or start from two tables and grow them.

## Scaffold from the template

```bash
sovrium init crm --template airtable
cd crm
SOVRIUM_SEED_PASSWORD=choose-a-password sovrium seed app.yaml
sovrium start app.yaml
```

The demo is a wholesale bakery's sales work: companies, contacts, deals, tasks, posts and inquiries. Sign in at `/sign-in` as `camille.renaud@fernhill.example` (admin) with the password you chose.

- **Overview** (`/`): the open pipeline by stage and the tasks due.
- **All companies** (`/companies`) and **All contacts** (`/contacts`): a grid each, with saved views.
- **All deals** (`/deals`), **Deals board** (`/deals/board`) and **Close dates** (`/deals/calendar`): drag a card to another stage to change the deal.
- **All tasks** (`/tasks`): the follow-ups, each linked to its deal.

:::details Other ways to scaffold

- **Without the demo data**: add `--no-demo`.
- **From your own Airtable base**: `sovrium init crm --from airtable:<baseId>` imports it into the same template. See **Migrate from Airtable to Sovrium**.
- **Without `--template`**: `sovrium init crm` scaffolds an empty app named `crm`.

:::

## Or start minimal and grow

A complete, runnable config with two tables:

```yaml
name: crm
version: 1.0.0
tables:
  - id: 1
    name: contacts
    fields:
      - id: 1
        name: full_name
        type: single-line-text
        required: true
      - id: 2
        name: email
        type: email
      - id: 3
        name: company
        type: single-line-text
  - id: 2
    name: deals
    fields:
      - id: 1
        name: title
        type: single-line-text
        required: true
      - id: 2
        name: stage
        type: single-select
        options: [lead, qualified, won, lost]
      - id: 3
        name: notes
        type: long-text
```

Keep the `id` each field has, and give a new field the next unused number.

:::details Why every field carries an `id`

Without ids, a field's id is its position. Inserting a field above another shifts every id after it, and the next migration reads that as a rename. Sovrium warns at validation.

:::

## Verify

With the minimal config running, `http://localhost:3000/api/tables/contacts/records` and `/api/tables/deals/records` answer. In the template, sign in and open **All contacts**.

## Next

- **Start from a template**: every `sovrium init` template.
- **Relational Fields**: link deals to contacts and companies.
- **Pages Overview**: add a pipeline board and record views.
