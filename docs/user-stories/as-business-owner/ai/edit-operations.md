# Change My App by Saying What I Need

> **Feature Area**: App changes - the edit operations (`add_entities`, `add_field`, `set_access`, `add_page`, `rename_label`, `where_is`, `add_automation`, `add_summary`)
> **Role**: Business owner
> **E2E Specs**: `specs/ai/edit-operations.spec.ts`
> **Contract**: [`US-CLI-COMMANDS-OP`](../../as-developer/cli/commands/op.md) · DEC-1875, DEC-1896, DEC-1899, DEC-1901, DEC-1904, DEC-1905 and DEC-1918 in [decisions.md](../../decisions.md)

## Context

A person changes their app by saying what they need, in their own words, to whichever AI they use.
Each change is one operation: business words in, a short plain answer out. The engine chooses the
stored names, the ids and the file; the person and the model only name things. Each operation below is
met as the person meets it, proven by what the app then does.

---

## US-AI-EDIT-OPERATIONS: Change my app by saying what I need, one sentence at a time

**As a** business owner,
**I want to** tell my assistant what my business tracks, which details it needs, who sees what,
which pages it wants and what things are called, and find my way around it,
**so that** my app follows my business without me learning how it is built.

**Status**: `[x]` Complete

### The six operations

#### `add_entities`: say what my business keeps track of, and have it in the app

The person wants to say "I have clients, and each invoice is for a client" and find both in my app, linked.

The first thing a person tells the assistant is what their business keeps track of: clients,
invoices, projects, bookings. One call adds all of them with their details and the links between
them. The engine chooses the stored names, the ids and the file; the person and the model only
name things.

A kind of thing sent with an empty list of details starts with its usual first detail, a name,
as one sent without details does: an empty list is no list, and the app would not start with a
kind of thing that has no detail at all.

Criteria: `CLI-OP-013`, `CLI-OP-014`, `CLI-OP-015`, `CLI-OP-041`, `CLI-OP-050`.

- A new kind of thing can be seen, added and changed by every signed-in member, and deleted by an
  admin; `set_access` narrows that.
- In an app nobody signs in to, a new kind of thing gets no access rule and no page, like the
  kinds of thing the app already has, and sign-in is not turned on. The answer says nobody signs in
  yet and hands over the one call that shows them: a page for signed-in people, which turns sign-in
  on. It never asks whether every visitor may see them, and never speaks of signed-in members or
  admins the app cannot have. Making records public is the person's decision, never a default.
- The stored name of a new thing is its name in lowercase with underscores ("Due date" is stored
  as `due_date`); the person's wording is kept as its label.
- A new kind of thing said without any detail starts with a required `Name`, so every record can
  be told apart in a list.
- A money detail counts in the currency the app already uses, else in euros.

#### `add_field`: ask for one more detail and have it on every record

The person wants to say "invoices need a due date" and have it on every invoice.

Most requests after the first day are one more detail: a due date on invoices, a phone number on
clients. The person says it in their own words; the model may say "invoice" for "Invoices", or
retry a call it already made.

A person detail picks someone who signs in to the app. In an app nobody signs in to there is
nobody to pick, so the detail is added as text, a place to type the name, and the answer says so
and why. The person asked to note who did something, and a weak model gets it done in one call
instead of being refused and having to try again. Turning sign-in on is a change to who can open
the whole app, not to one detail, so no detail ever turns it on, and the answer never asks for
consent to it. The same applies to a person detail among the details of a new kind of thing.

A detail added to a kind of thing the app already has is added optional, even when asked to be
required: the records already there have no value for it, and the app would not start with a
required detail they lack. The answer says it is optional and why, so the person's rule is not
silently dropped; it can be made required once every record has a value.

Criteria: `CLI-OP-016`, `CLI-OP-017`, `CLI-OP-018`, `CLI-OP-019`, `CLI-OP-036`, `CLI-OP-037`, `CLI-OP-044`.

#### `set_access`: say who may see a detail, and have the app keep it from everyone else

The person wants to say "only admins can see salaries" and know the others never see them.

"Only managers can see salaries" is one of the first rules an owner states, and one a weak model
must not get wrong. The operation takes the rule in the owner's words: who, what they can do, on
which kind of thing or which detail. It never creates a role: a role the app does not have is
refused with the roles it has.

In an app nobody signs in to, a rule for signed-in people or for a built-in role (admin, member,
viewer) turns sign-in on in the same change: email and password, nobody signs up by themselves,
the accounts come from the owner, whose own first account is made where they are: in the desktop
app's window, or from the terminal (DEC-1942). The answer says so, sign-in first (DEC-1943). Turning sign-in on opens nothing: what visitors could see, they still see, and nothing more. A
role the app does not have is still refused with the roles it would have, and sign-in is not turned
on.

Criteria: `CLI-OP-020`, `CLI-OP-021`, `CLI-OP-022`, `CLI-OP-038`, `CLI-OP-039`.

#### `add_page`: ask for a page and open it

The person wants to say "I want a page with all the invoices" or "a form people can fill in to contact us".

A page is chosen by its shape, never built from components: a list, a board, a calendar, or a form
to add a record. The engine builds the page, names its address and answers it as `showMe`, so the
assistant can open it for the person.

A form's button speaks the app's language: the engine's own word for sending a form ("Submit" in
an English app, "Envoyer" in a French one), never an English word written into a French app.

A page is for signed-in people unless the person says it is for anyone. In an app nobody signs
in to, a page for signed-in people turns sign-in on in the same change, as a rule for them does, so
"show me the suppliers after I sign in" is one request and one change. A signed-out visitor of that
page is sent to the app's sign-in page. A page never narrows a rule: over a kind of thing anyone
already sees, the page is added, the kind of thing stays open, and the answer says so and hands over
the rule that keeps it for signed-in people. Publishing records is the person's decision, never a
default.

Criteria: `CLI-OP-023`, `CLI-OP-024`, `CLI-OP-025`, `CLI-OP-033`, `CLI-OP-040`.

#### `rename_label`: rename something without touching its data

The person wants to say "call clients customers" and see the new word everywhere.

Owners rename things often ("we say customers, not clients"). A rename changes only the wording
the app shows: the stored name stays, so no data moves and nothing can be lost.

A page that shows the renamed thing under its old wording shows the new one: a column heading that
repeats the old label is renamed with it, so the person never reads the old word after "done". A
heading the person worded differently is theirs and is kept.

Renaming a kind of thing reaches the headings that name it: on any page, the column of a link to
it whose heading is its old singular or plural label, letter case ignored ("Client" when clients
become customers reads "Customer"), and that link detail's own label when it is the same word. A
heading that only contains the word ("Client reference") is the owner's and is kept. A link named
after the kind of thing never makes the rename ambiguous: the kind of thing is what was meant.

A rename the person asks for is done when the wording they read changes, the thing keeps its
identity and no data is lost. Whether the stored name changes too is the engine's choice, never
part of what the person asked: `rename_label` keeps it, which is what keeps the data.

A name sent with a word around the one the app has ("column room" for Room) is not guessed: it
is refused, and when exactly one name the app has is a whole word of it, the answer names it and
shows the rename call that fits, so the model makes that call instead of asking the person.

Criteria: `CLI-OP-026`, `CLI-OP-027`, `CLI-OP-034`, `CLI-OP-035`, `CLI-OP-052`.

#### `where_is`: ask where something is and be shown

The person says: ask "where are the due dates?" and be taken to the page that shows them.

Before changing something, the assistant has to find it; when the person asks "where do I see due
dates?", the answer is a page. `where_is` answers both, changes nothing, and spares a small model
from reading the configuration.

A search that finds nothing has not failed. When nothing in the app has that name and no name
is near it, the answer is a search with no places, not a refusal, and says it is not in the app
yet, which kinds of thing the app has, and the one plain way to record it: a detail of one of
them, added with `add_field`, a name being text. A model that looks before adding something new
reads a next step, not an error, and not a choice it would have to ask the person about; nor does
it go on searching other words, since the answer already says what the app holds. A misspelt
name still gets the name the person most likely meant.

Criteria: `CLI-OP-028`, `CLI-OP-029`, `CLI-OP-042`, `CLI-OP-048`.

### A first app, automations and figures

#### A first app in one call

The person wants to say "I run a bakery: I take standing orders from cafés and deliver every morning"
and see an app they can use straight away.

A first app is the kinds of thing the business keeps track of, each with a place to see and add
them. The assistant asks at most three questions (what they keep track of, who uses the app, what
they want to see first), then adds everything in one `add_entities` call. In an app people sign in
to, every kind of thing it adds comes with its own list page for signed-in people, the page
`add_page` would make; the answer names each page and offers the first. In an app nobody signs in
to, no page is added, because it would show the records to every visitor: the answer says so and
asks, as for any new kind of thing there.

Criteria: `CLI-OP-053`, `CLI-OP-054`.

#### `add_automation`: have the app do something by itself

The person wants to say "email the customer when an order comes in", "stamp the date when a task is
done", or "every weekday morning, chase the clients whose invoice is overdue".

An automation acts on one kind of thing. It runs when a record is added, when a record changes (and,
with conditions, only when it changes so that they hold), or on a schedule said in words ("every
weekday at 9:00"), for each record the conditions select. It does one thing: send an email, to an
email detail of the record or to an address, whose subject and message may quote a detail in braces
(`{Reference}`), or set a detail of the same record ("today" for a date). A schedule always says
which records: an email to every client every morning is never a guess. A schedule the app cannot
read is refused with one it can. Anything else (another service, a wait, several steps, a total over
many records) is not something the assistant can make here, and it says so to the person.

Criteria: `CLI-OP-055`, `CLI-OP-056`, `CLI-OP-057`, `CLI-OP-058`, `CLI-OP-059`, `CLI-OP-060`, `CLI-OP-061`.

#### `add_summary`: see a figure or a chart of my records

The person wants to say "how many open deals do I have?" or "show my sales per month".

A summary is one figure (a count, a total or an average) or, split by a choice or by month of a date,
one chart, over the records of one kind of thing, optionally only those that meet conditions. It
goes on a page the app has, or on a Dashboard page for signed-in people made the first time. The
figure is computed for whoever reads the page, from what they may see. In an app nobody signs in to,
a Dashboard would show the figures to every visitor, so the summary goes only on a page the person
already has. A total or an average needs a number or money detail.

Criteria: `CLI-OP-062`, `CLI-OP-063`, `CLI-OP-064`, `CLI-OP-065`; the same summary asked for twice,
`CLI-OP-239` in [my request is done when it can only mean one thing](edit-operations-resolve.md).

### `remember`: the app keeps a word or a rule I state in passing

Its own story: [the app keeps my words and rules](remember.md) (`US-AI-REMEMBER`).

### A refusal says why, and what to do next

The model that reads an answer may be a small one, and the person behind it is not technical. A
refusal it cannot act on ends the conversation. So every refusal for a change the app would not
start with (`would-break-app`) says, within its 500-byte summary and in the person's words:

1. **the cause**: which detail, kind of thing or page the change touched, and what the app is
   missing or would trip on; never an option name, a file excerpt or an engine error;
2. **the one next step**: a change the model can make instead, or the one thing to tell the person,
   never "try it another way" with nothing to try.

When the engine cannot tell the cause, the summary names what the change touched and tells the
model to tell the person that this change could not be made as asked.

A call whose arguments do not fit is refused with where the misplaced word belongs: a name given
beside several kinds of thing instead of inside each one, or a detail's kind given on the kind of
thing itself, is answered with the place it goes and the shape of a call that fits, so a small model
corrects the call instead of repeating it.

A call whose meaning is plain is not refused for its shape. One new kind of thing written flat, its
name beside its details (or beside a list holding only that kind of thing, under the same name or
none), is added as meant. A value left empty (nothing, or blank text) is no value: an optional word
sent empty, or an empty word the operation does not take, is passed over; a word the change needs
sent empty is still refused. A word the operation takes nowhere, sent with a value, is refused
naming it and what that part of the call takes.

A call that treats a kind of thing the app already has as new is answered with the call that
adds to it. Among the kinds of thing `add_entities` is asked to add, one the app has is refused as
already there, and the answer says to add the others without it and to give it its details with
`add_field`, showing that call built from the first detail sent for it. A name beside the list
that is a kind of thing the app has is answered the same way: it is already in the app, and the
detail is added with `add_field`, as the call shown. A detail linking to a kind of thing the app
neither has nor has anything near is refused, and the answer shows the plain call instead: the
same detail as text.

An answer never lets the person believe something that is not so. A change that cannot be used
in this app (a rule for admins where nobody signs in) is refused with its reason, never answered
`done`. When one change fits what the person asked, the engine makes it and the answer says what
it made instead and why, so a weak model is not left with a second call it may not make.

Criteria: `CLI-OP-036`, `CLI-OP-038`, `CLI-OP-043`, `CLI-OP-045`, `CLI-OP-046`, `CLI-OP-047`, `CLI-OP-049`, `CLI-OP-051`.

### Records never open to more people without the person

Opening records that already exist to more people needs the person's yes, through every door:
[the consent before records open](edit-operations-consent.md) (`US-AI-EDIT-OPERATIONS-CONSENT`).

### Acceptance Criteria

| Spec ID    | Criterion                                                                                                                                                                                                                                                                                                                | Status |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-OP-013 | GIVEN an app that tracks nothing yet, WHEN clients and invoices are added in one call with an invoice linking to its client, THEN the app starts, and a signed-in member records a client and an invoice for that client                                                                                                 | ✅     |
| CLI-OP-014 | GIVEN a link to a kind of thing the app does not have, WHEN the call runs, THEN it is refused with the nearest names the app has, and nothing is written                                                                                                                                                                 | ✅     |
| CLI-OP-015 | GIVEN an app that already tracks clients, WHEN "Client" is added again, THEN it is refused as already there, naming it, and nothing is written                                                                                                                                                                           | ✅     |
| CLI-OP-016 | GIVEN an app with invoices, WHEN a due date is added to "invoice", THEN the app starts and a signed-in member records an invoice with its due date and reads it back                                                                                                                                                     | ✅     |
| CLI-OP-017 | GIVEN a misspelt kind of thing, WHEN the detail is added, THEN it is refused with the name the person most likely meant, and nothing is written                                                                                                                                                                          | ✅     |
| CLI-OP-018 | GIVEN a detail the app already has, of the same kind, WHEN it is added again, THEN it answers done with nothing changed, and the file keeps its bytes                                                                                                                                                                    | ✅     |
| CLI-OP-019 | GIVEN a detail the app already has, of another kind, WHEN it is added, THEN it is refused as already there, naming the kind it has, and nothing is written                                                                                                                                                               | ✅     |
| CLI-OP-020 | GIVEN employees with a salary every member can read, WHEN only admins are allowed to see the salary, THEN a member reads the employees without their salary, and an admin reads it                                                                                                                                       | ✅     |
| CLI-OP-021 | GIVEN a role the app does not have, WHEN access is given to it, THEN it is refused with the roles the app has, and nothing is written                                                                                                                                                                                    | ✅     |
| CLI-OP-022 | GIVEN a rule about one detail, WHEN it asks who may add or delete it, THEN it is refused saying a detail can only be seen or changed, and nothing is written                                                                                                                                                             | ✅     |
| CLI-OP-023 | GIVEN invoices with records, WHEN a list page of invoices is added, THEN a signed-in member who opens the page it answers sees the invoices                                                                                                                                                                              | ✅     |
| CLI-OP-024 | GIVEN enquiries, WHEN a form page for anyone is added, THEN a visitor who is not signed in sends an enquiry through it, and an admin then reads that enquiry                                                                                                                                                             | ✅     |
| CLI-OP-025 | GIVEN a kind of thing with no choice detail, WHEN a board of it is asked for, THEN it is refused saying a choice detail is needed first, and nothing is written                                                                                                                                                          | ✅     |
| CLI-OP-026 | GIVEN clients, WHEN they are renamed customers, THEN the app finds them as customers, and their stored name, and so their data, is unchanged                                                                                                                                                                             | ✅     |
| CLI-OP-027 | GIVEN a name used in two kinds of thing, WHEN it is renamed without saying which, THEN it is refused naming both, and renaming it in one of them changes only that one                                                                                                                                                   | ✅     |
| CLI-OP-028 | GIVEN invoices with a due date shown on the invoices page, WHEN "due date" is looked for, THEN the answer names the detail, the kind of thing it belongs to and that page, and the file keeps its bytes                                                                                                                  | ✅     |
| CLI-OP-029 | GIVEN a misspelt name, WHEN it is looked for, THEN the answer offers the name the person most likely meant                                                                                                                                                                                                               | ✅     |
| CLI-OP-033 | GIVEN enquiries in an app whose language is French, WHEN a form page for anyone is added, THEN a visitor who opens it sees its button in French, "Envoyer", and sends an enquiry through it                                                                                                                              | ✅     |
| CLI-OP-034 | GIVEN invoices whose page shows the due date under its label and the amount under the owner's own wording, WHEN both details are renamed, THEN a member opening the page sees the due date's new name and the owner's wording kept                                                                                       | ✅     |
| CLI-OP-035 | GIVEN invoices linked to their client, the page heading the link "Client" and the client's reference "Client reference", WHEN clients are renamed customers, THEN it is done, the stored names stay, and a member opening the page sees the link headed "Customer" and the reference headed "Customer reference"         | ✅     |
| CLI-OP-036 | GIVEN bookings in an app without sign-in, WHEN a person detail is added to them, THEN it is done as a text detail, the summary saying it was added as text because nobody signs in to this app, sign-in is not turned on, and the same call again changes nothing                                                        | ✅     |
| CLI-OP-037 | GIVEN an app without sign-in, WHEN sessions are added with the engineer who runs each one as a person detail, THEN it is done, the engineer is a text detail, and the summary says why                                                                                                                                   | ✅     |
| CLI-OP-038 | GIVEN bookings in an app without sign-in, WHEN only admins may see them, THEN it is done: sign-in is turned on, nobody signing up by themselves, the rule keeps them for admins, and the summary says sign-in is now on; a role the app does not have is refused naming its roles, and nothing is written                | ✅     |
| CLI-OP-039 | GIVEN bookings in an app without sign-in, WHEN only signed-in people may see them, THEN it is done: sign-in is turned on the same way, the rule is written, nothing asks for consent, and the summary says only accounts the owner makes can open them                                                                   | ✅     |
| CLI-OP-040 | GIVEN bookings in an app without sign-in, WHEN a list page of bookings is added without saying who it is for, THEN it is done in that one call: sign-in is turned on, the page is for signed-in people, and the summary says the owner makes their account when the app opens; for anyone, it is a public page           | ✅     |
| CLI-OP-041 | GIVEN bookings with no access rule in an app without sign-in, WHEN rooms are added, THEN it is done, the rooms carry no access rule and get no page, sign-in is not turned on, and the summary hands over the page for signed-in people that shows them, never asking whether every visitor may see them                 | ✅     |
| CLI-OP-042 | GIVEN bookings, WHEN "sound engineer", which nothing in the app is called or resembles, is looked for, THEN the answer is a search with no places, not a refusal, saying it is not in the app yet and that it is added as a detail of a kind of thing, and nothing is written                                            | ✅     |
| CLI-OP-043 | GIVEN an app tracking bookings, WHEN rooms and rates are added with one name beside a list of two kinds of thing, or with a detail's kind on the room itself, THEN each is refused, nothing written, the summary saying where that word goes and showing a call that fits; the call written that way is done             | ✅     |
| CLI-OP-044 | GIVEN invoices, WHEN a required purchase order is added to them, THEN it is done as an optional detail, the summary saying it is optional because invoices already recorded have none, and a member records an invoice without it                                                                                        | ✅     |
| CLI-OP-045 | GIVEN an app tracking bookings, WHEN rooms with their name and hourly rate are added written flat, the name beside the details, beside a list of the details, or beside a list holding only rooms, THEN each is done as one kind of thing called Rooms with those two details, and nothing else is added                 | ✅     |
| CLI-OP-046 | GIVEN an app tracking bookings, WHEN a name is given beside a list of two kinds of thing, or beside one kind of thing that has another name, THEN it is refused, nothing written, the summary saying where the name goes                                                                                                 | ✅     |
| CLI-OP-047 | GIVEN an app tracking bookings, WHEN a call carries an empty value for an optional word or for a word the operation does not take, THEN it is done as if the word were left out; a word the change needs, sent empty, is refused; a word taken nowhere, sent with a value, is refused naming it and what that part takes | ✅     |
| CLI-OP-048 | GIVEN bookings, or clients and invoices, WHEN a name nothing in the app has or resembles is looked for, THEN the answer, with no places, names every kind of thing the app has and one way to record it, a detail added with add_field, a name being text, and offers no second way                                      | ✅     |
| CLI-OP-049 | GIVEN bookings, WHEN sound engineers and bookings are added together, or engineers are added with bookings named beside the list, THEN each is refused, nothing written, the answer saying bookings are already in the app and showing the add_field call for their detail; the calls it shows are done                  | ✅     |
| CLI-OP-050 | GIVEN bookings, WHEN rooms are added with an empty list of details, THEN it is done, the rooms starting with a required name as rooms sent without details do, and the app starts                                                                                                                                        | ✅     |
| CLI-OP-051 | GIVEN bookings, WHEN a detail linking to engineers, which nothing in the app is called or resembles, is added to them, THEN it is refused, nothing written, the answer showing the same detail as text; that call is done                                                                                                | ✅     |
| CLI-OP-052 | GIVEN bookings with a room detail, WHEN the room is renamed studio, the call naming it "column room", THEN it is refused, nothing written, with Room as the suggestion and the rename call that fits shown; a name holding no word the app has shows no call; the call shown is done                                     | ✅     |
| CLI-OP-053 | GIVEN an app with sign-in that tracks nothing yet, WHEN clients and invoices are added in one call, THEN each gets its own list page, the answer naming both pages and offering the first, and a signed-in member opening the invoices page sees an invoice recorded                                                     | ✅     |
| CLI-OP-054 | GIVEN an app nobody signs in to, WHEN rooms are added, THEN it is done with the rooms and no page, and the summary says nobody signs in and asks about visitors                                                                                                                                                          | ✅     |
| CLI-OP-055 | GIVEN orders with the customer's email, WHEN the customer is to be emailed each time an order is added, THEN the app starts and, when a member records an order, the customer receives an email whose subject carries the order's reference                                                                              | ✅     |
| CLI-OP-056 | GIVEN tasks with a status and a completion date, WHEN the date is to be stamped when a task becomes Done, THEN a task set to Done reads back today's date and a task set to Doing keeps none                                                                                                                             | ✅     |
| CLI-OP-057 | GIVEN invoices, WHEN every weekday at 9:00 each client whose invoice is Sent and due before today is to be emailed, THEN it is done, and testing that automation emails the client of the overdue invoice and not the client who paid                                                                                    | ✅     |
| CLI-OP-058 | GIVEN invoices, WHEN an email on a schedule is asked for without saying which records, THEN it is refused, nothing written, the summary showing a call that says which; that call is done                                                                                                                                | ✅     |
| CLI-OP-059 | GIVEN invoices, WHEN an automation is asked for "every other day", THEN it is refused, nothing written, the summary quoting a schedule the app can read                                                                                                                                                                  | ✅     |
| CLI-OP-060 | GIVEN orders with a reference, WHEN an email quotes "{Refrence}", THEN it is refused as an unknown name with Reference as the suggestion, and nothing is written                                                                                                                                                         | ✅     |
| CLI-OP-061 | GIVEN an automation just added, WHEN the same call is made again, THEN it is done with nothing changed and the file keeps its bytes; another automation under that name is refused as already there                                                                                                                      | ✅     |
| CLI-OP-062 | GIVEN deals, two open and one won, WHEN the number of open deals is asked for, THEN a Dashboard page is made and a signed-in member opening it sees the figure 2                                                                                                                                                         | ✅     |
| CLI-OP-063 | GIVEN orders over two months and a sales page listing them, WHEN sales per month are asked for on that page, THEN a member opening it sees a chart with one bar per month beside the list it already had                                                                                                                 | ✅     |
| CLI-OP-064 | GIVEN deals, WHEN a total of their name is asked for, THEN it is refused naming the details that can be totalled, and nothing is written                                                                                                                                                                                 | ✅     |
| CLI-OP-065 | GIVEN bookings in an app nobody signs in to, with a page for anyone, WHEN a count of bookings is asked for without a page, THEN it is refused, nothing written, the summary naming that page in the call that fits; that call is done                                                                                    | ✅     |

### Implementation References

- The operation table `src/domain/models/api/config/edit-operations.ts`; each operation's arguments
  in `src/domain/models/api/config/edit-operation-arguments.ts`, the field kinds and words in
  `src/domain/models/api/config/edit-operation-vocabulary.ts`, the answers in
  `src/domain/models/api/config/edit-operation-result.ts`.
- Every operation writes through the guarded writer `src/cli/commands/mcp-config-write.ts`.
