# Organization Pages

> The pages Sovrium draws where a person chooses the organisation she works in, opens a new one, or joins one from an email.

Use when the person asks: "where does a new customer create its space?", "someone who left a customer sees an empty app", "ask for the company number when a customer signs up".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  allowSignUp: true
  organizations: { creation: sign-up, table: customers }
tables:
  - name: customers
    fields:
      - { name: company_number, type: single-line-text, required: true } # asked
    permissions:
      read: [admin, 'organization:member']
      update: [admin, 'organization:owner']
languages:
  default: en
  supported: [{ code: en, locale: en-GB, label: English }]
  translations:
    en:
      sovrium.organizations.open.title: Open your workshop
```

An app with `auth.organizations` has three pages:

- `/choose-organization`: she chooses where she works.
- `/open-organization`: she opens one and becomes its owner, or reads what to do.
- `/join-organization`: she accepts an invitation (**Organization Invitation Page**).

## Constraints on who is sent there

- A signed-in person who works in no organisation is sent from a page that shows nothing without one, and that an owner may open: to `/choose-organization` when she belongs to any, else `/open-organization`. Any other page answers as usual.
- Such a page names `organization:owner` or `organization:member` in its `access`, or asks for a sign-in and holds an organisation's people, settings or keys, or reads or files records of a table outside `sharedTables`.
- Never sent: a visitor, a guest, an organisation's API key, or an administrator in no organisation, unless she skipped the passkey the app requires.
- The first two pages and `/device` ask a visitor, a guest or an API key to sign in, and keep their parameters.
- `auth.landingPath` naming one of the three pages, or `/device` with `deviceAuthorization`, is refused, your own page there included. Name it as a role's `defaultLanding`.
- A `defaultLanding` or `noAccessPath` naming the choosing or the opening page is for a person who works in none; one who works in an organisation is on the app's first page.
- `callbackURL` carries the page of this site she asked for. She goes back to it, or to where a sign-in lands if her role there does not open it.
- `/choose-organization` sends on whoever works in one. With `?closed=<organization id>` it stays and names the one just closed, if she belonged to it.

## Constraints on opening

- The page asks for the organisation's name, then each required field of `table` she may set.
- When the table requires a field with no default that an owner may not set, only an administrator opens one, as with `creation: staff`; `sovrium validate` warns. Give it a default, make it optional, or let `organization:owner` write it.
- `creation: staff`: only an administrator gets the form, with her passkey where the app requires one. Others read whom to ask.
- `creation: sign-up`: a person who belongs to none gets the form once her address is confirmed; before, a button sends a link.
- `creation: members`: any signed-in person gets the form.
- Past `AUTH_ORGANIZATIONS_PER_PERSON`, the form says so and opens nothing.
- Whoever has one but may not open more is sent to choose, or on.

## Constraints on the look and the words

- The pages wear the app's design, without its menus, and stay out of shared caches and search engines.
- Reword them under `sovrium.organizations.*`: `choose.*`, `open.*`, `join.*` and `role.*`. Keep the parts in braces, as in `Open {organization}`.
- To draw one yourself, declare a page at its address: it replaces Sovrium's, takes the same parameters and calls `POST /api/organizations/active` or `POST /api/organizations` (**Opening an Organization**).

## Prove it live

Sign up, confirm the address, open a page of customer records: `/open-organization` asks for the name and company number, then leads back.
