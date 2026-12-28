# Changing and Removing What the App Has

> Two operations correct what was built: one setting at a time, or one part taken out.

Use when the person asks: "make the email unique", "start every project at Brief", "show the due date between the reference and the amount", "turn off the order email", "make the app green", "we don't use purchase orders any more".

## Operation

```bash
sovrium op change --json '{"thing": "Email", "in": "Customers", "setting": "unique", "value": true}'
sovrium op remove --json '{"thing": "Purchase order", "in": "Invoices"}'
```

| Operation | Arguments                           | What it does                                         |
| --------- | ----------------------------------- | ---------------------------------------------------- |
| `change`  | `thing`, `in`?, `setting`, `value`? | Sets one setting of a detail, page, automation, app. |
| `remove`  | `thing`, `in`?                      | Takes out a detail, kind of thing, page, automation. |

`thing` is a detail (with `in`, the kind of thing, when several have it), a page by its title or address, an automation by its name, or "app". The settings each part takes:

| Part       | `setting` and its `value`                                                                                                     |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------- |
| detail     | `required` true or false; `unique` true or false; `default` one value; `choices` the whole list in order; `kind`              |
| page       | `title`; `details` the details shown, in order; `sort` "Due on" or "Due on, newest first"; `who` anyone, signed-in or roles   |
| automation | `on` true or false; `schedule` words such as "every Monday at 8:00"; `subject`; `message` (`{Detail}` is that detail's value) |
| app        | `colour` "#1f6f50" or a colour word; `add-role` the role's name                                                               |

## Constraints

- A setting the part does not take is refused, naming the ones it takes and a call that fits.
- `required` over records missing the detail, or `unique` over shared values, is refused with the count: fill them in or tell them apart first.
- Dropping a choice records still hold is refused with the count: change it on them first, or take it off where a detail holds several. Another word or other capitals is a drop: to rename, add the new name, move the records, drop the old one.
- A record in the trash counts too: an admin restores it and gives it another choice, or deletes it for good (**Soft Delete and Restore**).
- Changing a kind over held values, or removing a detail or kind of thing that holds values, asks first, with the count, and writes nothing until the person agrees.
- `kind` cannot become a choice, a status or a link: add a new detail with `add_field`, then remove the old one.
- A kind of thing another one links to is refused, showing the `remove` call for that link first.
- A name a page and a kind of thing share is refused, showing the call naming the page by address.
- Removing a kind of thing also removes the pages, forms and automations only it fed.
- An added role is lowercase with dashes ("Project managers" is `project-managers`). A `set_access` naming a role the app lacks is refused, showing the `add-role` call.
- A colour is six hex digits (write "#ffffff", not "#fff") or one of red, orange, yellow, green, teal, blue, indigo, purple, pink, brown, grey, black, each a shade dark enough for white text; another word is refused, naming these. The same twelve words are taken in French: rouge, orange, jaune, vert, sarcelle, bleu, indigo, violet, rose, marron, gris, noir.
- `thing` may be sent as `{"entity": …, "field": …}`, read as that detail in that kind of thing. `color` reads as `colour`.
- A kind of thing to remove, or one whose detail is to be changed, is never removed or changed unasked: `remove` of a kind of thing asks the person first, a detail named as a kind of thing is offered as its one removal in `choices`, and a detail's setting asked of a whole kind of thing offers each detail as a choice.
- `unique` and `required` read the text "true" or "false" as yes or no.
- A default asked of a kind of thing goes to its one choice detail offering it; another setting is refused with an example on its detail. An unknown `in` lists the kinds.
- A turned-off automation stays, unrun, until `on` is true again.
- Fonts, dark mode, languages, two-factor sign-in, calculated details, a consent banner, comments and saved views are out of reach: nothing is changed or made in its place, and the answer names the `sovrium docs` page for a developer.
- The same `change` twice changes nothing. Undo (the desktop's, or `_config_undo`) brings back what was removed.

## Prove it live

After `change` with `unique`, adding a second customer with the same email is refused. After `remove`, `sovrium op where_is --json '{"query": "purchase order"}'` finds nothing.
