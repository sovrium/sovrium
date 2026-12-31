# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Sovrium configuration (app.yaml + config/), rendered by the Sovrium binary on shadcn/ui base-nova; there is no hand-written front-end.

## Users

A small team that keeps a shared sheet of expenses, or any list it types into: the members who log their own rows, and the admin who approves them, sets the budgets and imports the old spreadsheet.

## Product Purpose

A team's spreadsheet workspace: an expense sheet you type into, budgets, free-form workbooks and a monthly report.

Harbourline Studio: the expenses of a small design studio, kept against a monthly budget per
category. The expense sheet is typed into like a spreadsheet, with formula and dropdown
columns, totals under the columns and saved views along its top; the budget sheet works out
what each category has spent and what is left; the workbooks hold free-form spreadsheets of
cells and formulas, such as next year's forecast; and the summary is the monthly report. Each
member reads only the expenses they paid for, and the admin closes the month for review.

## Capabilities and Constraints

- **Tables** (3): expenses, budgets, workbooks
- **Pages** (13): summary (`/`), the expense sheet (`/expenses`), an expense's history (`/expenses/:id/history`), the budget sheet (`/budgets`), the workbooks (`/workbooks`, `/workbooks/:id`), submit an expense (`/submit-expense`), trash (`/trash`), account (`/account`), assistant (`/assistant`), the published budgets (`/shared/budgets`), sign-in (`/sign-in`) and its two-step code page (`/two-step`)
- **Forms** (1): submit-expense
- **Automations** (6): expense-reference, expense-submitted, expense-status, close-the-month, read-an-invoice, nightly-reset (idle unless `SOVRIUM_SELF_SEED=reset`)
- **Agents** (1): spending-assistant (read only)
- **Singletons**: auth, design
- **Static assets**: `public/` (served at the site root)

Every page, table and automation of harbourline is declared in its configuration and run by the Sovrium binary; there is no application code to change.

## Brand Commitments

The product is named harbourline. Copy addresses the reader as "you".

## Evidence on Hand

Not recorded yet. Record real content, data and assets with their paths; do not invent customers, testimonials, figures or claims.
