# Edit Operation Answers

> What an edit operation answers: done, found, refused or needs-consent, the reason words, and what to tell the person next.

Use when the person asks: "did my change work?", "why was my change refused?", "it says it needs my consent", "when will I see the change in the app?".

## Operation

Every `sovrium op <operation>` call, or its `<app>_<operation>` tool over `sovrium mcp`, answers one JSON object, its `summary` at most 500 bytes of plain words. Exit 0 for `done` and `found`, else 1; over MCP a refusal is a tool error.

```json
{
  "status": "done",
  "summary": "Added Due date (date) to Invoices. It shows the next time the app starts.",
  "changed": [{ "kind": "field", "name": "Due date", "entity": "Invoices" }],
  "live": false,
  "waitsFor": "start"
}
```

## Constraints on done

- `done`: the file changed, or already said so (`changed` empty).
- `live`: `true` when the running app applied the files as this change left them, or as saved since (never as they stood just before it). Else, if something changed, `waitsFor` says what for: `start`, `restart` or `reload`.
- `waitsFor` `reload`: written, but the app has not said it holds it: still reloading, 0.52.0 or older (restart it after an upgrade), or it refused a later save (`status.json` says why). It shows once the app has reloaded; do not send it again.
- `changed` for a dropped choice: `gone`, each that left; `startsWithNone`, no starting choice any more.
- `openToAnyone` when signed-in people are still anyone, for a page or a kind of thing kept for them: `records` (anyone can read the records shown) or `sign-up` (anyone can get signed in, by signing up or as a guest). A kind of thing added to such an app says so.
- A change that turned sign-in on lists `{ "kind": "sign-in", "name": "Sign-in", "showMe": "/login" }` first in `changed` (the app's own sign-in page when it names one), and its summary opens on it.
- A change the running app refuses is put back and refused (would-break-app), unless the file was saved since (kept) or the put-back failed (the file keeps it, the history the previous one); the summary says which.

## Constraints on found, refused and consent

- `found`: `where_is` lists `places`, each with a `showMe` page path. A kind of thing comes with all its details, in the summary or its place's `details`. An empty search names the kinds, and three ways on: a list of some records (`add_page` with `if`), a new detail (`add_field`), a new kind (`add_entities`). A search for sign-in ("login page") answers its page as `showMe`, or the `add_page` call that turns it on. `add_page` asked for a sign-in page the app has (as its kind of page, its `page` or its `entity`, "signed-in" included) answers `found`, with that page, never added. Its summary opens on "Sign-in is already on", as does the refusal of such a page naming no kind of thing.
- `refused`: nothing written; `reason` is one of invalid-arguments, unknown-name, ambiguous-name, already-exists, missing-prerequisite, file-changed, would-break-app, database-would-refuse, not-allowed-here, not-found (`remember` asked to forget what the glossary does not hold), out-of-reach (something the app can do that no operation sets yet, such as two-factor sign-in, a font, a dark mode, more languages, a calculated detail or an automation sending to Slack, Teams or an outside system: the summary names it, says nothing was changed and nothing else was made in its place, and gives the `sovrium docs` page for a developer; never write it by hand. An automation is out of reach wherever the call names the place: in `do`, inside a `do` sent as a group, in its `name`, or in `to` (an email address excepted; a `#channel` always is), before any other argument is checked; its message is never read for it); `suggestions`: the nearest names to retry with. A call missing a word it needs names it and the words it takes. A kind of thing the app does not have is answered with the ones it has; only `add_page` also hands the `add_entities` call that adds it, other operations name `add_entities` for when a new kind of thing was asked for. A list or group sent as text holding it in JSON is read as what it holds. An `if` that is not a list is answered with a condition built from the kind's own details: with a date and a choice, two, the date before today and the choice other than its last option, except in a rule keeping people to their own records. A refusal always shows a call to make; a call sent with nothing gets a complete example of that operation, on the app's own first kind of thing and its details. Every call an answer shows is a whole call of the operation, made of the names the call sent where they fit (a name sent inside an object is placed where the operation takes it, anything else left out), the rest from the app's own names, and is accepted as shown. A default a detail's kind cannot hold (an email default that is no address, a number default that is text) is refused, naming the kind. When a call could mean a few things in the app, the answer also lists them as `choices` (one to six), each a `label` in the app's own names and a complete `call`: make the one the person picks. A page of a kind of thing the app does not have offers none in an app that tracks nothing yet: its answer hands the `add_entities` call to make first. Labels are on one line, within 60 bytes; two that read the same are not offered. A summary can be read to the person as it is. A name `remove` or `change` finds nowhere is answered with the app's details. A `who` outside the list on a kind of thing with a person detail hands the whole `set_access` call keeping each person to their own records.
- `not-allowed-here` also answers every operation that writes while the config points at a hidden file, or into the data directory: the summary names the file to move to an ordinary folder. `where_is` still answers, and `remove` takes out the one part that points there.
- `needs-consent`: it would lose data, remove a whole kind of thing (even an empty one: its pages, forms and automations go with it), open existing records to anyone, or add an automation step that could carry anything of the run outside the app: only working on records, loops, branches, waits, data and date steps, an in-app notification, and an email or text to exactly one account or to the record's own email or phone are known to stay inside; any other step is asked first, by its kind and where it goes. A value holding a list, a display name or text around an address is asked first, naming each address it would send to; where anyone can sign up, an account is not enough. A call into another automation is asked first when that one, or one it calls, sends outside. An automation that deletes records, seeds the app or removes an instance when it runs is too, counting what it would delete; one that only changes records is not. Nothing was written. `losses` names every detail that goes, one an earlier change took out included, with its count (`null`: unreadable, or more than 10,000). Only the person may allow it, in Sovrium's desktop app.

## Prove it live

Run the same `add_field` call twice: the second answers `done` with `changed` empty. Send `"kind": "colour"` and it answers `refused`, `invalid-arguments`, exit 1.
