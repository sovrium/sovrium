# Changing and Removing What the App Has

> Two operations correct what was built: one setting at a time, or one part taken out.

Use when the person asks: "make the email unique", "start every project at Brief", "show the due date between the reference and the amount", "turn off the order email", "make the app green", "we don't use purchase orders any more".

## Operation

```bash
sovrium op change --json '{"thing": "Email", "in": "Customers", "setting": "unique", "value": true}'
sovrium op remove --json '{"thing": "Purchase order", "in": "Invoices"}'
```

| Operation | Arguments                           | What it does                                               |
| --------- | ----------------------------------- | ---------------------------------------------------------- |
| `change`  | `thing`, `in`?, `setting`, `value`? | Sets one setting of a detail, page, automation, app.       |
| `remove`  | `thing`, `in`?                      | Takes out a detail, kind of thing, page, form, automation. |

`thing` is a detail (with `in`, the kind of thing, when several have it), a page by its menu line, title or address, a form to remove by its address ("/forms/enquiry"), an automation by its name, or "app". The settings each part takes:

| Part       | `setting` and its `value`                                                                                                   |
| ---------- | --------------------------------------------------------------------------------------------------------------------------- |
| detail     | `required` true or false; `unique` true or false; `default` one value; `choices` the whole list in order; `kind`            |
| page       | `title`; `details` the details shown, in order; `sort` "Due on" or "Due on, newest first"; `who` anyone, signed-in or roles |
| automation | `on` true or false; `schedule` as "every Monday at 8:00" or cron; `subject`; `message` (`{Detail}` is that detail's value)  |
| app        | `colour` "#1f6f50" or a colour word; `add-role` the role's name                                                             |

## Constraints

- A setting the part does not take is refused, naming the ones it takes and a call that fits.
- `required` over records missing the detail, or `unique` over shared values, is refused with the count: fill them in or tell them apart first.
- A record in the trash counts too (not for `unique`), and a refusal it causes says that it is there: an admin restores it and changes it, or deletes it for good (**Soft Delete and Restore**).
- Dropping a choice records hold, changing a kind some values do not fit, or removing a detail with values asks first, with the count, and writes nothing until the person agrees.
- A list that adds a choice and leaves out one that records hold is refused, with the whole list to send: a choice is taken out in a call of its own.
- A dropped choice leaves its records empty, or on the `default` when the detail is `required`; required with none, it is refused: set one, or change those records. The answer names each choice that left, and a start left with none. Another spelling (capitals, accents) is the same choice: all that names it follows.
- A menu, a form question or a button's picker offers a new choice beside its neighbour, and loses a dropped one. A detail an automation fills from this one takes the same choices, its records counted too. The answer says when no page offers the new one.
- A new `kind` keeps every value it can hold ("42" as a number) and clears the others; of a value it can hold only in part (19.99 as a rating, a moment as a date) it keeps the nearest, and asks first. A link, a person or a file some records hold is refused, with the `add_field` call for a detail beside it.
- `kind` cannot become a choice, a status or a link: add a new detail with `add_field`, then remove the old one.
- A kind of thing another one links to is refused, showing the `remove` call for that link first.
- A name a page and a kind of thing share, or two pages, is refused, showing the call naming the page by address. "The clients page" is the page.
- A form a page shows is not removed alone: the refusal names those pages.
- A page or form removed takes its menu lines with it, and a group left empty. A button or link elsewhere that leads there stays; the answer names its page.
- Removing a kind of thing also removes the pages, forms and automations only it fed. While it holds records, the trash included, it is refused with their number: delete them for good first.
- Removing a detail also takes it off the columns, sheets, form questions and automation values that only list or fill it; the answer names the pages, forms and automations it leaves.
- A detail something needs (a formula, a total, a filter, the order of a list, a condition, a text quoting it) is refused, naming that thing: change or remove it first. So is the only column of a table, or the only value an automation writes.
- An added role is lowercase with dashes ("Project managers" is `project-managers`). A `set_access` naming a role the app lacks is refused, showing the `add-role` call.
- A colour is six hex digits (write "#ffffff", not "#fff") or one of red, orange, yellow, green, teal, blue, indigo, purple, pink, brown, grey, black, each a shade dark enough for white text; another word is refused, naming these. All twelve work in French: rouge, orange, jaune, vert, sarcelle, bleu, indigo, violet, rose, marron, gris, noir.
- `thing` may be sent as `{"entity": …, "field": …}`, read as that detail in that kind of thing. `color` reads as `colour`.
- `remove` of a kind of thing always asks the person first. A detail named as a kind of thing is offered as its one removal in `choices`; a detail's setting asked of a kind of thing offers each detail as a choice.
- `value` sent as text is what it says: "true" or "false" for a yes or no, "20" for the default of a number, `'["Draft", "Sent"]'` for `choices` and `details`.
- A default asked of a kind of thing goes to its one choice offering it; another setting is refused. A default the detail cannot hold is refused (a day: "today" or 2026-01-31); one worked out takes none. An unknown `in` lists the kinds.
- A turned-off automation stays, unrun, until `on` is true again.
- Fonts, dark mode, languages, two-factor sign-in, calculated details, a consent banner, comments and saved views are out of reach: nothing is changed or made in its place, and the answer names the `sovrium docs` page for a developer.
- The same `change` twice changes nothing. Asking again for what was removed does not bring its values back.

## Prove it live

After `change` with `unique`, adding a second customer with the same email is refused. After `remove`, `sovrium op where_is --json '{"query": "purchase order"}'` finds nothing.
