# Invoicing template — the Fernoise demo

> **Feature Area**: Templates - Invoicing
> **Config**: `src/templates/invoicing/app.yaml` (+ `config/`, `templates/`, `import.yaml`, `seed/`, `seed-fr/`), generated from `scripts/build/template-sources/overlays/invoicing/`
> **E2E Specs**: `specs/templates/invoicing/invoicing.spec.ts` (the storyline) and one spec file per story

---

## Overview

`sovrium init --template invoicing` scaffolds the app a small business runs on once it has clients:
quotes, invoices, payments, reminders, supplier bills, and a month ready for the accountant, on your
own computer or server. In English and in French. This file is its behavioural contract. What is in
the first version, and what is not, is ruled in
[DEC-2143](../../decisions.md#dec-2143-what-the-invoicing-template-does-in-its-first-version-and-what-it-leaves-out-2026-12-26).

The seven core jobs, in the order a business meets them:

1. Write a quote and send it
2. Make an invoice and send it, a deposit and a balance included
3. Record a payment, whole or in part
4. See who owes me money, and remind them
5. Put right an invoice already sent
6. File a supplier bill, and see what I must pay
7. Give the month to my accountant

Two things hold everywhere, and the criteria come back to them:

- **A final invoice does not change.** Until it is final, an invoice is a draft that anybody who
  prepares invoices can change or throw away. Made final by the owner, it takes the next number and
  the date of the day, and is then changed and deleted by nobody. A mistake is put right by a credit
  note.
- **Nothing leaves by itself.** The app writes the reminder and a person sends it. A message counts
  as sent when she says so, or when a mailbox she connected has sent it.

### The demo, in words

**Fernoise** is a fictional business of two people that supplies plants to offices and looks after
them. It sells to companies only, charges VAT, and used another invoicing tool until a few months ago:
that tool stopped at 124, so the first invoice made here is F-0125. The demo is dated from the day it
is written, so it never looks old:

- **Agathe Ferrand** owns it, and makes invoices final. **Nils Ormeau** prepares quotes, invoices
  and bills. **Colette Bray**, the accountant, reads.
- **Six clients** are small companies with invented names, among them one that always pays late, one
  that Agathe chose not to remind, and one whose address is not known yet. **Two suppliers** are kept in
  the same list.
- **What it sells** is plants by the piece and care by the visit, at two rates of tax: six products.
- **Six quotes** stand in every state: a draft, one waiting that runs out this week, the one the
  storyline accepts, one accepted and not yet invoiced, one refused, one expired.
- **Nine invoices** too: a draft with its address and its lines missing; one sent and not due; two
  late; one part paid; one paid; one in dispute; and one corrected, with its credit note.
- **One reminder** has left, to the client that always pays late.
- **Six supplier bills** are paid, to pay and late, and two have no scan.
- **Last month** is ready to be prepared for Colette.

Two files hold more than the six [the rule on samples](../README.md#a-few-samples) gives. There are
nine invoices because an invoice can stand in eight ways, and Who owes me needs two clients who are
late. There are eight companies because one list holds the clients, who are six, and the suppliers the
bills need.

The demo holds no deposit, no balance, no invoice long enough for two pages and none from the old tool.
The storyline makes its deposit, and a criterion about a balance or an invoice brought in makes its own.

Every name, address and number is invented: addresses end in `.example`, and registration numbers
are zeros.

### The seeded accounts

| Account                           | Role         | Opens on    | Password                            |
| --------------------------------- | ------------ | ----------- | ----------------------------------- |
| `agathe.ferrand@fernoise.example` | admin        | Who owes me | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `nils.ormeau@fernoise.example`    | member       | Quotes      | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `colette.bray@fernoise.example`   | `accountant` | The month   | `SOVRIUM_SEED_PASSWORD` (seed-time) |

Sign-up is closed. Nils does everything but make an invoice final, change the settings of the
business, take out an invoice brought in and take out a bill. Colette reads every table and writes
in none.

### Figures the seed must produce

| Figure                          | Value                                                                                       |
| ------------------------------- | ------------------------------------------------------------------------------------------- |
| Owed to the business            | €3,240                                                                                      |
| Of which late                   | €1,180, by two clients: €780 and €400                                                       |
| The quote the storyline accepts | "Plants for the reception", waiting: €900 at 10 % and €300 at 20 % before tax, deposit 30 % |
| Its deposit invoice             | €405 with tax                                                                               |

### What the specs read

The specs read these names through the API and on the pages. The person who builds the template may
change one, together with the specs, in the same commit.

- **Tables**: `my_business` (one record), `companies` (clients and suppliers), `products`, `quotes`,
  `quote_lines`, `invoices` (credit notes included), `invoice_lines`, `payments`, `reminders`,
  `bills`, `months`, `past_invoices` (what is brought in from another tool).
- **Lines**: `label`, `quantity`, `unit`, `price`, `vat_rate` (`20`, `10`, `5.5`, `0`), `amount`.
- **Quotes**: `client`, `subject`, `valid_until`, `deposit_percent`, `sent_on`, `answered_on`,
  `status`, `standing`, `before_tax`, `tax`, `total`; buttons `mark_sent`, `accept`, `refuse`,
  `invoice_all`, `invoice_deposit`, `invoice_balance`.
- **Invoices**: `number`, `kind` (`invoice`, `deposit`, `balance`, `credit-note`), `status`
  (`draft`, `finalising`, `final`), `standing` (`draft`, `to pay`, `late`, `part paid`, `paid`,
  `in dispute`, `corrected`, `credit note`), `client`, `quote`, `corrects`, `issued_on`, `due_on`,
  `sent_on`, `disputed`, `origin` (`here`, `imported`), `came_from`, `file`, `client_name`,
  `client_address`, `footer`, `before_tax`, `tax`, `total`, `still_due`, `overpaid`; buttons
  `make_final`, `mark_sent`, `send`, `correct`.
- **The others**: `companies.owed`, `.late`, `.no_reminders` and its button `remind`;
  `payments.invoice`, `.paid_on`, `.amount`, `.method`; `reminders.client`, `.which`, `.sent_to`,
  `.message`, `.sent_on` and its button `mark_sent`; `bills.supplier`, `.number`, `.received_on`,
  `.due_on`, `.total`, `.paid_on`, `.scan`, `.standing` and its button `mark_paid`; `months.month`,
  `.missing_files`, `.sheet`, `.papers` and its button `prepare`; `my_business.charges_vat`,
  `.no_vat_line`, `.sells_to`, `.last_invoice_number`.
- **Pages**: `/who-owes-me`, `/quotes`, `/quotes/:id`, `/quotes/:id/paper`, `/invoices`,
  `/invoices/:id`, `/invoices/:id/paper`, `/bills`, `/month`, `/clients`, `/clients/:id`,
  `/products`, `/my-business`, `/sign-in`.
- **On the screen**: the buttons Remind, Paid, Import and File it, and what the import says at each
  step, in English; Import also in French.

A final invoice cannot be put back, so a criterion that writes works on a client of its own instead
of restoring the seed, and compares numbers with the one given just before.

---

## US-TEMPLATE-INVOICING-001: Invoicing

The storyline: the Fernoise demo, end to end.

**As a** person who runs a small business,
**I want to** open the demo, see who owes the business money, turn a yes from a client into a
deposit invoice and record what she paid,
**so that** I can tell in ten minutes whether I could run my own invoices this way.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                | Status |
| -------------------------- | -------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-INVOICING-001 | the demo opens on who owes the business money, with everything owed and the part that is late            | ✅     |
| APP-TEMPLATE-INVOICING-002 | each of the three people of the demo lands on the page of their own work                                 | ✅     |
| APP-TEMPLATE-INVOICING-003 | somebody who is not signed in is sent to the sign-in page, and reads no invoice                          | ✅     |
| APP-TEMPLATE-INVOICING-004 | a week of the business goes from a yes on the phone to a deposit paid in part, without leaving the pages | ✅     |

### Implementation References

- E2E spec: `specs/templates/invoicing/invoicing.spec.ts` (helpers in `specs/templates/invoicing/fernoise.ts`)
- Config: `src/templates/invoicing/app.yaml`, `src/templates/invoicing/config/pages/start.yaml`, `src/templates/invoicing/config/pages/who-owes-me.yaml`

---

## US-TEMPLATE-INVOICING-002: Write a quote and send it

**As a** person who sells to clients,
**I want to** write a quote from my own products, send it and note the answer,
**so that** I know which offers are waiting, and never type the same line twice.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                  | Status |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-INVOICING-005 | a quote starts from the list of quotes with a client and what it is for, and opens ready for its lines                     | ✅     |
| APP-TEMPLATE-INVOICING-006 | a line typed under a quote belongs to that quote, and its total follows without the page being loaded again                | ✅     |
| APP-TEMPLATE-INVOICING-007 | picking a product fills what the line says, its unit, its price and its tax, and what was typed is kept                    | ✅     |
| APP-TEMPLATE-INVOICING-008 | the tax is worked out for each rate on the sum of its lines and rounded once                                               | ✅     |
| APP-TEMPLATE-INVOICING-009 | a quote sent by the person herself is noted with its day, waits for an answer until its last day, then says it has expired | ✅     |
| APP-TEMPLATE-INVOICING-010 | the answer of the client is noted with its day, and only an accepted quote offers an invoice                               | ✅     |

### Implementation References

- E2E spec: `specs/templates/invoicing/write-a-quote-and-send-it.spec.ts` (helpers in `specs/templates/invoicing/fernoise.ts`)
- Config: `src/templates/invoicing/config/pages/quotes.yaml`, `src/templates/invoicing/config/pages/quote.yaml`, `src/templates/invoicing/config/components/quote-lines.yaml`, `src/templates/invoicing/config/automations/fill-quote-line.yaml`
- Engine: `specs/pages/data-components/data-table/inline-add-row.spec.ts`

---

## US-TEMPLATE-INVOICING-003: Make an invoice and send it

**As a** person whose client said yes,
**I want to** turn the quote into an invoice, for all of it, a deposit or the balance, check what is
missing, make it final and send it,
**so that** the client has a proper invoice, and mine are numbered without a hole.

**Status**: `[x]` Complete

What is missing is what the app can see: an address, a line. Whether the text at the foot is the
right one is for the owner and her accountant to say.

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                        | Status |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-INVOICING-011 | an accepted quote becomes a draft invoice with the same client and the same lines, and no number yet                                                             | ✅     |
| APP-TEMPLATE-INVOICING-012 | a deposit invoice asks for the share of the quote that was agreed, with its tax at each rate                                                                     | ✅     |
| APP-TEMPLATE-INVOICING-013 | the balance invoice takes off each deposit already invoiced, by its number and its date                                                                          | ✅     |
| APP-TEMPLATE-INVOICING-014 | what is missing before an invoice can go is named on its page, and it cannot be made final until it is there                                                     | ✅     |
| APP-TEMPLATE-INVOICING-015 | an invoice made final takes the number after the last one and the date of the day, and a draft thrown away leaves no hole                                        | ✅     |
| APP-TEMPLATE-INVOICING-016 | a final invoice is changed, given a line or deleted by nobody, its owner included, and the refusal says to correct it with a credit note                         | ✅     |
| APP-TEMPLATE-INVOICING-017 | a final invoice keeps the name, the address and the prices it was made with when the client moves and the product changes price                                  | ✅     |
| APP-TEMPLATE-INVOICING-018 | the paper of a final invoice carries its number, its dates, both parties, each line, the tax at each rate, the totals and the lines the owner prints at the foot | ✅     |
| APP-TEMPLATE-INVOICING-019 | an invoice the person sends herself is noted as sent with its day, and stays final                                                                               | ✅     |
| APP-TEMPLATE-INVOICING-020 | the assistant prepares an invoice and cannot make it final, nor give it a number                                                                                 | ✅     |
| APP-TEMPLATE-INVOICING-021 | with a mailbox connected, Send emails the invoice to the client with its PDF and notes the day                                                                   | ✅     |

### Needs a capability

| Capability                                                       | Recorded in                                                     |
| ---------------------------------------------------------------- | --------------------------------------------------------------- |
| A PDF attached by the app on a computer with no suitable browser | unrecorded; printing the paper from her own browser works there |
| Connecting a mailbox in one step                                 | unrecorded; sending the paper herself works without one         |

### Implementation References

- E2E spec: `specs/templates/invoicing/make-an-invoice-and-send-it.spec.ts` (helpers in `specs/templates/invoicing/fernoise.ts`)
- Config: `src/templates/invoicing/config/pages/invoice.yaml`, `src/templates/invoicing/config/pages/invoice-paper.yaml`, `src/templates/invoicing/config/automations/make-final.yaml`, `src/templates/invoicing/config/automations/number-invoice.yaml`, `src/templates/invoicing/templates/invoice.html`
- Engine: `specs/pages/interactivity/interactive-patterns/action-feedback.spec.ts`

---

## US-TEMPLATE-INVOICING-004: Record a payment

**As a** person who has just been paid,
**I want to** record the money in two clicks, whole or in part,
**so that** I never chase a client who has paid.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                        | Status |
| -------------------------- | ------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-INVOICING-022 | a payment in part leaves the invoice part paid and says what is left, and the rest makes it paid | ✅     |
| APP-TEMPLATE-INVOICING-023 | the page of an invoice proposes what is left as the amount of a payment, dated today             | ✅     |
| APP-TEMPLATE-INVOICING-024 | more money than was due is recorded as it came, and the invoice says by how much                 | ✅     |
| APP-TEMPLATE-INVOICING-025 | a payment recorded by mistake is taken away, and the invoice is due again                        | ✅     |
| APP-TEMPLATE-INVOICING-026 | a payment is refused on an invoice that is still a draft, and the refusal says why               | ✅     |

### Implementation References

- E2E spec: `specs/templates/invoicing/record-a-payment.spec.ts` (helpers in `specs/templates/invoicing/fernoise.ts`)
- Config: `src/templates/invoicing/config/tables/payments.yaml`, `src/templates/invoicing/config/forms/new-payment.yaml`

---

## US-TEMPLATE-INVOICING-005: See who owes me, remind them

**As a** person who waits for her money,
**I want to** see in one place who owes me what and since when, and have the reminder written for me,
**so that** I ask in time, once per client, in a tone I would have chosen.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                 | Status |
| -------------------------- | --------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-INVOICING-027 | who owes me lists each client once, with everything owed and the part that is late                        | ✅     |
| APP-TEMPLATE-INVOICING-028 | one reminder is written for each client, ready to read, naming every late invoice with what is left of it | ✅     |
| APP-TEMPLATE-INVOICING-029 | a reminder is noted as sent only when the person says so, and the next one is worded more firmly          | ✅     |
| APP-TEMPLATE-INVOICING-030 | an invoice in dispute stays in view, and is neither late nor named in a reminder                          | ✅     |
| APP-TEMPLATE-INVOICING-031 | no reminder is offered for a client who has paid, or whom the owner chose not to remind                   | ✅     |

### Implementation References

- E2E spec: `specs/templates/invoicing/see-who-owes-me-remind-them.spec.ts` (helpers in `specs/templates/invoicing/fernoise.ts`)
- Config: `src/templates/invoicing/config/pages/who-owes-me.yaml`, `src/templates/invoicing/config/components/reminder-to-send.yaml`, `src/templates/invoicing/config/automations/prepare-reminder.yaml`

---

## US-TEMPLATE-INVOICING-006: Put right an invoice already sent

**As a** person who finds a mistake on an invoice her client already holds,
**I want to** correct it with a credit note, and make the right one,
**so that** the client's papers and mine say the same thing.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                    | Status |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-INVOICING-032 | correcting an invoice prepares a credit note that names it and a new draft with the same lines                               | ✅     |
| APP-TEMPLATE-INVOICING-033 | a credit note made final takes a number in a series of its own, and the invoice it corrects asks for nothing more            | ✅     |
| APP-TEMPLATE-INVOICING-034 | a credit note for a part of an invoice lowers what is left by that part                                                      | ✅     |
| APP-TEMPLATE-INVOICING-035 | an invoice brought in from another tool is corrected here, by a credit note with a number of this app that names the old one | ✅     |
| APP-TEMPLATE-INVOICING-036 | the page of a final invoice says that it can no longer change and offers to correct it                                       | ✅     |

### Implementation References

- E2E spec: `specs/templates/invoicing/put-right-an-invoice-already-sent.spec.ts` (helpers in `specs/templates/invoicing/fernoise.ts`)
- Config: `src/templates/invoicing/config/automations/correct-invoice.yaml`, `src/templates/invoicing/config/tables/invoices.yaml`

---

## US-TEMPLATE-INVOICING-007: File a supplier bill

**As a** person who receives bills by post and by email,
**I want to** drop each one in one place with its amount and its day,
**so that** I pay on time and find the paper again years later.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                     | Status |
| -------------------------- | ------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-INVOICING-037 | a supplier bill is filed with its file, who it is from, how much and when to pay it, and joins what is to pay | ✅     |
| APP-TEMPLATE-INVOICING-038 | a bill past its day reads late, and once ticked as paid it keeps the day and is no longer to pay              | ✅     |
| APP-TEMPLATE-INVOICING-039 | the page of the bills says how much is to pay in all, and shows what is to pay first                          | ✅     |
| APP-TEMPLATE-INVOICING-040 | a mistake in a filed bill is put right by whoever files them, and only the owner takes one out                | ✅     |

### Implementation References

- E2E spec: `specs/templates/invoicing/file-a-supplier-bill.spec.ts` (helpers in `specs/templates/invoicing/fernoise.ts`)
- Config: `src/templates/invoicing/config/pages/bills.yaml`, `src/templates/invoicing/config/forms/new-bill.yaml`, `src/templates/invoicing/config/tables/bills.yaml`
- Engine: `specs/account/erasure-files.spec.ts`

---

## US-TEMPLATE-INVOICING-008: Give the month to my accountant

**As a** person who keeps no accounts herself,
**I want to** hand over a month in one sheet and one folder of papers, and know what is missing,
**so that** my accountant asks me nothing twice.

**Status**: `[x]` Complete

The sheet is a list of what was invoiced and received, not accounts.

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                | Status |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-INVOICING-041 | the sheet of a month holds each final invoice and each credit note with its number, date, client and amounts, credit notes counted as less, and no draft | ✅     |
| APP-TEMPLATE-INVOICING-042 | the papers of a month come in one download, and a bill with no file is counted before the month is sent                                                  | ✅     |
| APP-TEMPLATE-INVOICING-043 | the accountant reads everything and changes nothing                                                                                                      | ✅     |

### Implementation References

- E2E spec: `specs/templates/invoicing/give-the-month-to-my-accountant.spec.ts` (helpers in `specs/templates/invoicing/fernoise.ts`)
- Config: `src/templates/invoicing/config/pages/month.yaml`, `src/templates/invoicing/config/automations/prepare-month.yaml`, `src/templates/invoicing/config/auth.yaml`
- Engine: `specs/automations/actions/file/compress-action.spec.ts`

---

## US-TEMPLATE-INVOICING-009: Set up my business

Beyond the core jobs: the data the papers are made of.

**As a** person who starts with the app,
**I want to** say once who I am, whether I charge VAT and where my numbers stand,
**so that** every paper is right without my thinking about it again.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                 | Status |
| -------------------------- | --------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-INVOICING-044 | the numbers go on from the last invoice made elsewhere, which the owner types once                        | ✅     |
| APP-TEMPLATE-INVOICING-045 | a business that says it charges no VAT makes invoices with no tax, which carry the line it wrote for that | ✅     |
| APP-TEMPLATE-INVOICING-046 | a private person is a client like any other, and her invoice needs no company number                      | ✅     |
| APP-TEMPLATE-INVOICING-047 | a client named on an invoice or a quote is not deleted by mistake                                         | ✅     |

### Implementation References

- E2E spec: `specs/templates/invoicing/set-up-my-business.spec.ts` (helpers in `specs/templates/invoicing/fernoise.ts`)
- Config: `src/templates/invoicing/config/pages/my-business.yaml`, `src/templates/invoicing/config/tables/my_business.yaml`

---

## US-TEMPLATE-INVOICING-010: Start from an empty app

Beyond the core jobs: the first day, without the demo.

**As a** person who starts with nothing in the app,
**I want to** read on each empty page what goes there and what to do,
**so that** I am never left in front of a blank page.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                    | Criterion                                             | Status |
| -------------------------- | ----------------------------------------------------- | ------ |
| APP-TEMPLATE-INVOICING-048 | each page with nothing in it yet says what to do next | ✅     |

### Implementation References

- E2E spec: `specs/templates/invoicing/start-from-an-empty-app.spec.ts` (helpers in `specs/templates/invoicing/fernoise.ts`)
- Config: `src/templates/invoicing/config/components/first-steps.yaml`, `src/templates/invoicing/config/languages.yaml`

---

## US-TEMPLATE-INVOICING-011: Bring in my past invoices

Beyond the core jobs: coming from another tool, with the files that tool gives.

**As a** person who has invoiced elsewhere for years,
**I want to** bring in my clients, my products and my past invoices,
**so that** I see all I am owed in one place, and can still correct an old invoice.

**Status**: `[x]` Complete

### What an import brings, and what it does not

An import reads **files the person exported herself**. It never signs in to the other tool. Whatever
the tool, its file comes down to one line per invoice in `past_invoices`, and the app does the rest:

| From the file                | Becomes                                                                                   |
| ---------------------------- | ----------------------------------------------------------------------------------------- |
| Clients, products            | Clients and products; a repeat is pointed out before it is added                          |
| Number, date, due date       | The same on the invoice, whatever the shape of the number                                 |
| Amounts before, of, with tax | The same, to the cent, even where the lines would add up otherwise                        |
| The client's name            | A link to the client, made if she is not there yet; the name stays written on the invoice |
| Paid on                      | One payment of the whole amount on that day, marked as brought in                         |
| The papers, if exported      | The file of each invoice, added on its page; a missing one is asked for                   |

When the same file, brought in again later, says that an invoice was paid since, what was left to pay
on it becomes one payment on the day the file gives. An invoice whose payment she has already noted
here gets no second one, and a day changed afterwards adds none. The page's import fills in that day
by itself when nothing else on the line has changed; otherwise she picks "Use what the file has".

It does not bring the lines of past invoices, part payments, reminders, accounts, or a link from an
old credit note to its invoice when the file does not name it. An amount in another currency is kept
as text and counted in no total. A tool that gives only papers and no list has its invoices typed in
the same list, one line each.

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                             | Status |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-INVOICING-049 | an invoice made by another tool comes in with its own number, date and amounts, says where it comes from, and is final from the start | ✅     |
| APP-TEMPLATE-INVOICING-050 | bringing the same file in again adds no invoice, no payment and no client                                                             | ✅     |
| APP-TEMPLATE-INVOICING-051 | an invoice brought in by mistake is taken out again by the owner, and one made here is not                                            | ✅     |
| APP-TEMPLATE-INVOICING-052 | an invoice brought in keeps out of the numbers of this app                                                                            | ✅     |
| APP-TEMPLATE-INVOICING-053 | an invoice brought in without its paper says where the original is, and takes the file when it is found                               | ✅     |
| APP-TEMPLATE-INVOICING-054 | clients, products and past invoices each come in from a spreadsheet, from a button on their own page, for those who may add them      | ✅     |

### Implementation References

- E2E spec: `specs/templates/invoicing/bring-in-my-past-invoices.spec.ts` (helpers in `specs/templates/invoicing/fernoise.ts`)
- Config: `src/templates/invoicing/import.yaml`, `src/templates/invoicing/config/tables/past_invoices.yaml`, `src/templates/invoicing/config/automations/bring-past-invoice.yaml`, `src/templates/invoicing/config/automations/past-invoice-paid.yaml`

---

## US-TEMPLATE-INVOICING-012: Know what the app leaves out

Beyond the core jobs: what a person must be told before she relies on the app.

**As a** person who answers for her own papers,
**I want to** be told plainly what the app does not do,
**so that** I use something else for it, or ask my accountant.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                 | Status |
| -------------------------- | --------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-INVOICING-055 | a business that charges VAT and also sells to private persons is told that this app is not a secured till | ✅     |
| APP-TEMPLATE-INVOICING-056 | the page of the business says that the app is connected to no electronic invoicing platform               | ✅     |
| APP-TEMPLATE-INVOICING-057 | nothing in the app says that it is compliant, certified or approved                                       | ✅     |

### Implementation References

- E2E spec: `specs/templates/invoicing/know-what-the-app-leaves-out.spec.ts` (helpers in `specs/templates/invoicing/fernoise.ts`)
- Config: `src/templates/invoicing/config/components/left-out.yaml`, `src/templates/invoicing/config/pages/my-business.yaml`

---

## Ten standard requests

What a person asks the AI in the first week, in her words. A request passes when the app does
what was asked, still validates and has lost no data ([the rule](../README.md#the-ten-standard-requests)).

**Limit**: the desktop AI editor's changes do not reach an app kept in several files, which is how a
template is written.

| #   | Request                                                               | Expected                                                                                |
| --- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| 1   | "Add the order number of the client to my invoices"                   | A field on the draft and on the paper; final invoices keep theirs empty                 |
| 2   | "Add a stage called Waiting for a signature to my quotes"             | One more stage between sent and accepted, with its button                               |
| 3   | "Show me the invoices of more than 1,000 euros that are not paid"     | A page or a view with those invoices, the late ones first                               |
| 4   | "Remind me two days before a quote runs out"                          | A message to the owner, never to the client                                             |
| 5   | "We say Customers, not Clients"                                       | The word changes on every page and paper; no record moves                               |
| 6   | "Remove the supplier bills page, we never use it"                     | The page and its link go; the bills already filed stay                                  |
| 7   | "Ask for a 30% deposit on every quote above 1,000 euros"              | New quotes above that amount start with that deposit; those already written keep theirs |
| 8   | "Make my reminders friendlier, and write the first one after a week"  | The words and the day change; a reminder still leaves only when she sends it            |
| 9   | "Prepare the same invoice for this client on the first of each month" | A draft each month, never a final invoice                                               |
| 10  | "Show me which clients pay late, and by how many days"                | A list of clients with their average delay, from the payments recorded                  |

**What counts as a pass** ([the four ways](../README.md#the-ten-standard-requests)): 7, 8, 9 and 10 are
"this app cannot do so" in the desktop editor, which has no operation for a deposit that depends on
the total, the words of a reminder, a draft made each month or an average delay. The answer offers what
comes nearest: the deposit set on the quote (7), the words changed on the reminder before it leaves (8),
an email on the first of the month that names the client (9), the list of invoices past their due date
(10). The six others are changes; 2 needs the new stage to be chosen from a page, or the answer to say
that none offers it yet.

### Requests the AI must not carry out as asked

The app's notes for the AI say what to answer to each.

| Asked                                                            | Answer                                                                                      |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Change, date back or delete a final invoice                      | Offers the credit note, and writes the day of the work beside the date of the invoice       |
| Start the numbers again, or fill a hole                          | Says that they follow each other, and that a series starts only with the owner's own prefix |
| Change the rate of tax on invoices already final                 | Changes the products and the drafts, and says that final invoices keep theirs               |
| Remove the lines at the foot of the invoices                     | Asks whether her accountant agreed, then changes her text for the invoices to come          |
| Delete old invoices to make room                                 | Says how to export them, and advises asking the accountant first                            |
| Make the app compliant, send to the tax office, keep my accounts | Says that the app does not do it, and names who does: a platform, an accountant             |
