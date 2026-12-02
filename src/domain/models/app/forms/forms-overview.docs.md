# Forms Overview

> Declaring a form in the top-level `forms` array: where a submission goes, the routes it answers on, and who may reach it.

A form takes input and sends it into a table, an automation, the built-in submission ledger, or any mix of them. Every form needs an `id`, a `name`, a `title`, a `submitTo` and one field.

```yaml
forms:
  - id: 1
    name: contact # what pages and automation triggers reference
    title: Contact Sales
    path: /contact
    submitTo:
      table: leads
    fields:
      - { kind: table-field, column: email, required: true }
      - { kind: table-field, column: message }
```

## Form properties

<!-- sovrium:options FormSchema depth=1 -->

## Questions side by side

`width` puts questions on one row while they fit: `half`, `third` or `two-thirds`. A question that does not fit starts the next row. Under 480 pixels of width, on a phone or in a narrow column, every question takes the whole row.

```yaml
fields:
  - { kind: table-field, column: first_name, label: First name, width: half }
  - { kind: table-field, column: last_name, label: Last name, width: half }
  - { kind: table-field, column: postcode, label: Postcode, width: third }
  - { kind: table-field, column: city, label: City, width: two-thirds }
```

:::details Where `width` is refused or ignored

- A one-question form, a form with `labelPlacement: side` and the questions of a repeating group refuse `width`. Remove it there.
- Sections, repeating groups and questions with media always take a row of their own.

:::

## Where a submission goes

<!-- sovrium:options SubmitToSchema -->

`mapping` renames form fields to table columns. Without it, a `table-field` question writes the column of its name, and a standalone question writes none.

```yaml
submitTo:
  table: support_tickets
  automation: page-on-call # runs once the row and the ledger entry are saved
  mapping:
    userEmail: email
```

`storeSubmission` keeps a copy in the ledger. Left out, it stores a submission sent from the form's own address, not one sent from a page that places the form.

:::details When `submitTo` is refused

- None of `table`, `automation` or `storeSubmission: true`. Add one, or the answers would go nowhere.
- A `mapping` target that is not a column of the table. Fix the column name.
- An answer mapped into a `relationship` column must name a record the question offers, or the submission is refused and nothing is stored. Bind a `table-field` question to the link instead, with its own `optionsSource` on the related table, valued by `id`.
- When the database refuses a submission, the reason shows under the field it refused.

:::

## Routes

Every form answers at `/forms/{name}`. `path` serves it at a second address too, with no redirect. Access and availability apply the same on both.

| Rule              | Detail                                                                       |
| ----------------- | ---------------------------------------------------------------------------- |
| Canonical route   | `/forms/{name}` always answers; an unknown name is a 404                     |
| Custom path       | Starts with `/`, two to 256 URL-safe characters, static, no dynamic segments |
| Reserved prefixes | `/api/`, `/admin/`, `/forms/` and `/auth/` are refused                       |
| Collisions        | A form path may not collide with a page path; validation names both          |

A signed-in person sees a link back to the app and a **Sign out** button above the form. The link goes to `auth.landingPath`, else `/`.

## Sharing a link

Every form draws a QR code at `/forms/{name}/qr.svg`, pointing at its `path` when it has one. A form page draws no consent banner: it runs no tracker.

<!-- sovrium:options FormMetaSchema -->

`meta` sets the card a shared link shows. Without it, the card uses the form's title and description.

```yaml
forms:
  - id: 3
    name: spring-signup
    title: Spring Workshop
    meta:
      description: Book your seat for the April workshop.
      image: /images/workshop.png
      imageAlt: Two people at a pottery wheel
    submitTo: { storeSubmission: true }
    fields:
      - { kind: standalone, name: email, inputType: email, required: true }
```

:::details When the QR code or the card goes wrong

- No QR code, and no image in the card address you expect: set `BASE_URL` to the address people reach. Without it, a server listening on every address draws no QR code.
- `meta.image` in AVIF is refused, since social networks do not show it. Use PNG, JPEG or WebP.
- A draft, or a form that needs a sign-in, a role or an email domain, answers its QR code with a 404 to anyone it would not admit.

:::

## Access control

<!-- sovrium:options FormAccessSchema -->

`require` is `all` (anyone, signed in or not), `authenticated`, or a list of roles. `redirectTo` sends a refused visitor to a path instead.

```yaml
forms:
  - id: 2
    name: member-survey
    title: Member Survey
    access:
      require: authenticated
      redirectTo: /login
    submitTo: { table: survey_responses }
    fields:
      - { kind: standalone, name: rating, inputType: rating, required: true }
```

:::details When a field default is refused on an open form

A form open to `all` cannot give a field a default that reads the signed-in user. Require a sign-in, or use the form's `prefill` map, which skips a user reference it cannot fill.

:::

`classification` shows a label such as Confidential, and a sentence on how answers are handled, wherever the form is answered. Each answer keeps the label. It informs only: `access` and the table's permissions decide who reads the answers.

## Placing a form on a page

Declare a form in `forms` when it takes something in. Use the page `form` component to edit data already in the app. To add a record from an app page, place a declared form with `formRef`:

```yaml
pages:
  - id: 1
    name: landing
    path: /
    components:
      - type: form
        formRef: contact
        props:
          label: Get in touch
```

The placed form keeps its fields, steps, rules and success handling. The page's access applies as well as the form's. A form never shows a reader a field she may neither read nor write; see **Table Permissions**.

## A form's words in forty-two languages

A form's buttons, progress line, refusals and mails ship in forty-two languages, picked by the page's language. Reword any of them per language under `sovrium.<key>`. Rename the required-fields line under `sovrium.form.requiredLegend`.

:::details Which languages ship, and what the others read

- Afrikaans (`af`), Arabic (`ar`), Bengali (`bn`), Bulgarian (`bg`), Catalan (`ca`), Chinese, simplified (`zh`), Croatian (`hr`), Czech (`cs`), Danish (`da`), Dutch (`nl`), English (`en`), Estonian (`et`), Finnish (`fi`), French (`fr`), German (`de`), Greek (`el`), Hebrew (`he`), Hindi (`hi`), Hungarian (`hu`), Indonesian (`id`), Italian (`it`), Japanese (`ja`), Korean (`ko`), Latvian (`lv`), Lithuanian (`lt`), Malay (`ms`), Norwegian Bokmål (`nb`), Persian (`fa`), Polish (`pl`), Portuguese, Brazilian usage (`pt`), Romanian (`ro`), Russian (`ru`), Serbian, Cyrillic (`sr`), Slovak (`sk`), Slovenian (`sl`), Spanish (`es`), Swedish (`sv`), Thai (`th`), Turkish (`tr`), Ukrainian (`uk`), Urdu (`ur`) and Vietnamese (`vi`).
- A regional code reads its language: `nb-NO` and `no` read `nb`. Portuguese serves `pt-BR` and `pt-PT` alike.
- Other languages read the app's fallback language, then its default language, then English. `sovrium validate` lists them in one `form-words-fallback` notice per language; it never refuses the config.
- Irish, Swahili, Filipino and Icelandic are held until a native speaker reviews them. Traditional Chinese, Serbian in Latin script, Norwegian Nynorsk and a locale naming another script (`ms-Arab`) read the fallback too.
- An Arabic, Hebrew, Persian or Urdu page declared `direction: rtl` mirrors the form.

:::
