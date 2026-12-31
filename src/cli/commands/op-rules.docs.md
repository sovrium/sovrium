# Edit Operation Rules

> The rules the edit operations apply to names, details, pages, passwords and sign-in, and the fix for each refusal they cause.

Use when the person asks: "add a Users list", "store the Wi-Fi password", "make the due date required", "rename Clients to Customers", "remember that a client means a paying customer".

## Operation

```bash
sovrium op add_entities --json '{"name": "Rooms", "fields": [{"name": "Capacity", "kind": "number"}]}'
sovrium op remember --json '{"term": "client", "meaning": "a paying customer"}'
```

## Config

`add_entities` with no details writes a kind of thing with a required `Name`:

```yaml
tables:
  - name: desks
    label: Desk
    labelPlural: Desks
    fields:
      - { id: 1, name: name, label: Name, type: single-line-text, required: true }
```

## Constraints on kinds of thing and details

- One kind of thing may be written flat: `{"name": "Rooms", "fields": [...]}`, or its name beside a list of its details or of only it. A name beside two kinds of thing is refused.
- `entities` may also be a group keyed by each kind's name, `{"Rooms": {"fields": [...]}}`; it is read as the list.
- A new kind of thing without details (or an empty list) gets a required `Name`; with sign-in, members see, add and change it, admins delete.
- With sign-in, each kind of thing `add_entities` adds gets its list page; without sign-in, none.
- A kind of thing the app has, sent to `add_entities` as new (in the list or as the name beside it), and a link to a kind of thing nothing in the app resembles, are refused with the `add_field` call that fits.
- A name is heard as any word the app shows for it: in each of its languages, for one or for several, with an article or "page", "list", "field" or "form" beside it. A page answers to its menu line, title, heading, stored name and address.
- A new kind of thing or detail the app already shows in any of its languages ("Téléphone" beside Phone) is refused (already-exists), naming the one there is.
- A name sent with another word around one the app has ("column room" for Room) is refused, suggesting that name and the call that fits.
- An empty value (null, blank text) is left out; a needed word left empty is refused, as is a word with a value taken nowhere, named.
- In `remove`, a detail can also be named as `{"entity": "Invoices", "field": "Status"}` in `thing`; it is read as that detail in that kind of thing.
- A detail the kind of thing already has is refused (already-exists) with the `change` call that sets it (required, unique, default, choices). Sent again with a `default`, `required` or `unique`, the same kind and the same choices, it sets each as `change` sets it.
- A status starts each new record at its first choice. A file or files detail is kept in the app's private storage, declared by the operation when the app has none. added-on, added-by, changed-on and number-in-order are filled by the app; on records already there, added-on and changed-on show their real dates, added-by stays empty.
- A name databases keep for themselves ("Order", "Where") is shown as said and stored under another name (`order_detail`).
- A condition on a choice the detail does not offer is refused, naming its choices, with one as the example. A value that cannot be read is refused saying how to write it; no example repeats it.
- A call the app leaves one reading is made, and the answer says what it took it to mean: a default asked of a kind of thing goes to its one choice detail offering the value; a kind of page sent as `page` is the kind of page, and no kind of page is a list; a kind of page may be said in French: liste, calendrier, formulaire; a condition on a date may say today in French, « aujourd'hui »; one condition outside its list, or a detail and its value (`{"Owner": "me"}`), is that condition, a value opening with a test (`{"Due on": "before today"}`, "not Done", "empty") being that test and the rest; a condition sent as text whose every part reads is those conditions; a `who` outside its words with the owner kept to "me" is signed-in people seeing their own; a word the glossary holds for one thing is that thing, except in `remove`. `entity` may be sent as `{"name": …}`; a `kind` of entity, field or detail beside a name says which is meant and is otherwise left out. A close spelling, any other sentence or two candidates are never resolved.

## Constraints on sign-in and access

- A rule never creates a role: an undeclared one is refused, listing the app's roles and the `change` call that adds it.
- With nobody signing in: a person detail is text; a new kind of thing gets no rule, the answer handing over its `add_page` call; a page (for signed-in people unless asked for anyone) or a rule not for anyone turns sign-in on, sign-up closed. Nothing opens to visitors.
- `add_page` with `page` (a page's title or address) adds the list, board or calendar to that page; who opens it is unchanged. A form takes neither `page` nor `if`. Without `page`, asking for a page the app already has (a page holding only the same list, board or calendar over the same kind of thing, for the same people, with no `if`; or a form adding the same kind of thing, for the same people) answers `done` with `changed` empty and that page's address as `showMe`, and writes nothing: the list page `add_entities` made is never made twice. A title alone does not tell two pages apart; an `if`, another `by` or another audience does.
- A page added belongs to the app: a line in the menu the other pages show, beside the pages of the same kind of thing; its title in the frame they wear and on its tab; and, for a list, the columns the app's own list of that kind shows. An app whose pages share no frame gets the page alone. Where the app keeps its words once per language, each language gets the same words, and the answer names those left to translate, also for a new kind of thing or detail.
- No page takes the sign-in page's address (the app's own, else `/login`): a page titled "Login" gets the next free one.
- `set_access` reads `can` in other words too, alone or as a list of one: `view` and `read` as `see`, `create` as `add`, `edit` and `update` as `change`, `remove` as `delete`, and in French voir, ajouter, modifier, supprimer.
- `set_access` with `if` keeps the rule to the records meeting it, by equal-to or not-equal-to; "me" on a person detail is "their own". Another person's record answers not found; an admin reaches every one.
- A kind of thing named for the accounts people sign in with ("Users", "User accounts", "Accounts", "Logins", "Utilisateurs", "Comptes utilisateurs", "Comptes") is refused (already-exists) in `add_entities` and as the new name in `rename_label`: sign-in is built in. So is a `who` word (anyone, signed-in, roles) or a sign-in page's word ("Login", "Sign in", "Connexion") in `add_entities`. "Members", "People" and "Contacts" are accepted.

## Constraints on passwords, renames and the glossary

- A text detail whose name holds password, passcode or mot de passe as whole words, plural included, is stored write-only (`writeOnly: true`): nobody reads it back, and the answer says so and that people who sign in already have their own password. Hyphens, underscores, dots and slashes read as spaces and joined words are split ("Wi-Fi passwords", "MotDePasse"). "Passport number", `pass`, `mdp`, `pwd` and "Passphrase" are ordinary details.
- `rename_label` giving a text detail such a name, alone or with its kind of thing, makes it write-only in the same write: values already kept stay stored, no longer shown back. A rename never makes a write-only detail readable again.
- `rename_label` of a kind of thing changes the word in every label that says it (menu, titles, headings, buttons, forms, details), for one and for several, in the language it was said in: "Add a client" becomes "Add a customer", "Client reference" becomes "Customer reference". A text of more than six words stays; the answer counts those, and names what each other language keeps. Stored names, addresses, choice values and `$t:` keys never change.
- Without `in`, a kind of thing is meant before a detail of the same name. A detail renamed alone takes the columns and form questions headed with its old name. A detail that would take the name of another one of its kind keeps its label, and the answer names both.
- "Series", "species" and "news" are the same in the plural.
- Two kinds of thing shown under the same name are told apart by what each belongs to: "Lines of Quotes" and "Lines of Invoices". Every answer and operation uses that name; "Lines" alone is refused (ambiguous-name), naming both. A rename of one leaves the other.
- `remember` takes exactly one `term` or one `rule` per call and writes only the glossary, never the decisions register. A word needs a `meaning`, a `for` or an `avoid`. The same word again replaces its entry, keeping its first spelling; the same rule again is `done` with nothing written. Its answer starts "Remembered" and carries no `showMe`: it is a note for assistants, which the app does not apply. A rule's answer names `change` and `set_access`, which would hold it.

## Prove it live

`sovrium op add_entities --json '{"entities": [{"name": "Users"}]}'` answers `refused`, `already-exists`; the same call with `"Desks"` answers `done`, the config gains the table above, and `sovrium validate` passes.
