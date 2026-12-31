# Build a CRM with Sovrium

> Stand up a working CRM in minutes: scaffold from the `crm` template, whose demo is a small company's contacts and deals, or start from a minimal two-table contacts-and-deals config you can grow.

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

Keep the `id` each field has, and give a new field a large number the file does not use, such as `1734502817`. Without ids, a field's id is its position: inserting a field above another shifts every id after it, and the next migration reads that as a rename. Sovrium warns at validation.

## Or scaffold the template

```bash
sovrium init crm --template crm
cd crm
SOVRIUM_SEED_PASSWORD=choose-a-password sovrium seed app.yaml
sovrium start app.yaml
```

The demo is a solar roofing company's contacts, deals, calls and enquiries, dated from today. `sovrium seed app.yaml --dir seed-fr` loads it in French. Sign in at `/sign-in` as `nora.quill@quillmoor.example` (admin) with the password you chose. Each person picks English or French in the menu.

- **Today** (`/today`): late and due tasks, deals with nothing planned. Tick a task off, or log the call with it.
- **Contacts** and **Companies**: a page each: what comes next, every call, their deals.
- **Deals** (`/deals`): drag a card to another stage. Dropping it on **Lost** asks why.
- **Enquiries** (`/enquiries`): answers of the public form `/forms/enquiry`. **Follow up as a deal** adds the contact and the deal.
- **Figures** (`/figures`): in play, won, and why the rest was lost.

Four roles: `admin` does everything, `member` sells, `assistant` keeps contacts and calls without seeing amounts, `viewer` only reads. Sign-up is closed: an admin adds each person.

## Bring your own lists

Scaffold with `--no-demo`, then open **Bring in a file** (`/bring-in`): it takes companies, contacts, deals and calls, in that order, and links them by name. `sovrium init crm --from airtable:<baseId>` imports a base into the same template (**Migrate from Airtable to Sovrium**). `import.yaml` lists other column names it recognises; add yours.

Without `--template`, `sovrium init crm` writes an empty app.

## Prove it live

After the operations, `add_page` answers `showMe: /deals-board`: the board opens there, signed in, once the app restarts. With the minimal config running, `http://localhost:3000/api/tables/contacts/records` and `/api/tables/deals/records` answer. In the template, sign in as the admin: **Today** opens on the late tasks.

## Next

- **Templates & Examples**: every `sovrium init` template.
- **Relational Fields**: link deals to contacts and companies.
- **Pages Overview**: add a pipeline board and record views.
