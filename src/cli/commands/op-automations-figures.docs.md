# Automations and Figures in Business Terms

> Two operations make the app act by itself or show a figure, from what the person says.

Use when the person asks: "email the customer when an order comes in", "stamp the date when a task is done", "every weekday, chase the clients whose invoice is overdue", "how many open deals do I have?", "show my sales per month".

## Operation

```bash
sovrium op add_automation --json '{"name": "Remind late payers", "entity": "Invoices", "when": "schedule", "schedule": "every weekday at 9:00", "if": [{"detail": "Status", "is": "equal-to", "value": "Sent"}, {"detail": "Due on", "is": "before", "value": "today"}], "do": "email", "to": "Client email", "subject": "Invoice {Number} is overdue", "message": "It was due on {Due on}."}'
sovrium op add_summary --json '{"entity": "Deals", "show": "count", "if": [{"detail": "Stage", "is": "equal-to", "value": "Open"}], "title": "Open deals"}'
```

| Operation        | Arguments                                                                                                                                           | What it does                                |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `add_automation` | `name`, `entity`, `when` (added, changed, schedule, by-hand), `schedule`?, `if`?, `wait`?, `do` (email, set), `to`?, `subject`?, `message`?, `set`? | Sends an email or sets a detail, by itself. |
| `add_summary`    | `entity`, `show` (count, total, average), `of`?, `by`?, `if`?, `title`?, `page`?                                                                    | A figure, or a chart with `by`.             |

A condition is `{ detail, is, value }`, `is` one of equal-to, not-equal-to, before, after, at-least, at-most, empty, filled (these two take no value); `greater-than` reads as `after`, `less-than` as `before`. A date's value is a day (`2026-01-31`) or words: "today", "in 2 days", "30 days ago", "next 7 days", "this month"; a month is 30 days. A person's is "me", the person reading, on a page only. Any other value is refused, with how to say it. A condition can also be sent as text, its parts joined by "and", each a detail, a test (`=`, `!=`, `<`, `>=`, `is`, `is not`, `before`, `more than`, `is empty`) and a value, as in `Status != Done and Due on < today`; "or" is never read, since every condition must hold. `{Detail}` in a subject or message is that detail's value. `to` is "me" (the owner of the app), an email detail of the record, a detail naming a person, or an address. `set` is `{ detail, value }` on the same record.

## Constraints

- `added` runs when a record is added; `changed` with `if` runs only when a record changes so that `if` holds. `when` also reads `new` and `create` as `added`, `change` and `update` as `changed`.
- A schedule acts on each record `if` selects; one without `if` is refused with a call that has one. So does `by-hand`, run from the console or the desktop app. An email leaves once per record found, not one list.
- In a sentence, "more than 30 days ago" is `before` that day, "less than" `after` it; as the test beside such a day, `more-than` or `>` is refused, saying which is which.
- `wait` ("2 days", "1 hour") pauses before the action, up to weeks.
- "me" means nobody in `if`: test whether a detail naming a person is `empty` or `filled`.
- A schedule is words ("every weekday at 9:00") or a cron expression ("0 9 * * 1-5"); another is refused, quoting ones that work.
- A detail named in `to`, `if`, `set` or braces that the kind of thing lacks is refused with the nearest names; a `set` value it cannot hold too.
- `to` is one address, an email detail, a detail naming one person (the address of that person's account) or "me". A record with nobody there gets no email. "me" is the first administrator account of the app, whose address is written in the automation; without one, it is refused: make the owner's account, or give an address. Anything else is refused.
- It is stored under its name in dashes ("Remind late payers" is `remind-late-payers`).
- The same call twice changes nothing; another automation under a used name is refused.
- Out of reach (another service, several steps, a total in an email): say so, never write it by hand.
- Emails leave once the operator sets `SMTP_HOST`.
- `total` and `average` need `of`, a number or money detail; another is refused, naming those.
- `by` a choice: a bar per option; `by` a date: a bar per month.
- A page shows the same figure or chart once: asked for again under another `title`, it is answered done with nothing changed, naming the title it has. Another `if`, `of` or `by` is another figure, as are the same conditions in another order.
- `page` is a page the app has, by name or address. Without it, a Dashboard page at `/dashboard` for signed-in people, made once and reused.
- Where nobody signs in, a summary without `page` is refused with the call that names one of the app's pages.

## Prove it live

`sovrium automations test remind-late-payers --input run.json` (`run.json`: `{"trigger":{}}`) sends one email per overdue invoice. Signed in, `/dashboard` shows "Open deals" with its count.
