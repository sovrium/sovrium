# Records Never Open to More People Without Me

> **Feature Area**: App changes - the consent an edit needs before existing records open to more people
> **Role**: Business owner
> **E2E Specs**: `specs/ai/edit-operations-consent.spec.ts`
> **Decisions**: DEC-1930 and DEC-1934 in [decisions.md](../../decisions.md)
> **Companion Stories**: [change my app by saying what I need](edit-operations.md) (`US-AI-EDIT-OPERATIONS`), [the desktop editor's builder](../../as-developer/cli/commands/assist.md) (`US-CLI-COMMANDS-ASSIST`)

## Context

The edit operations change the app in a sentence. A sentence that lets more people see, change or
delete records the business already holds is a decision only the person makes, whichever door the
change comes through.

---

## US-AI-EDIT-OPERATIONS-CONSENT: Records never open to more people without me

**As a** business owner,
**I want to** be asked, with the number of records concerned, before any change lets more people
see, change or delete records my business already holds,
**so that** no assistant, tool or file edit opens my clients' details to strangers without my yes.

**Status**: `[x]` Complete

Letting more people see, change or delete records that already exist is the person's decision,
never the AI's. Whatever door the change comes through (the desktop app, the terminal, an AI tool
connected to one app or to several), an operation that would open existing records to more people
writes nothing and answers that it needs the person's consent, counting the records it would open.
A hand-written whole file that opens them is held the same way, and no argument lifts the hold.
What opens: anyone may see them; a detail hidden until now shown to anyone on records anyone
already sees; anyone may change or delete them. Letting anyone add a record opens nothing that
exists and is not held.

"Anyone" is everyone the app lets in: a visitor who is not signed in, a person who signs up through
any way in that allows it (with the role new accounts get, so a role list naming that role counts),
and a guest who enters without an account. The rules are read as the app applies them, a kind of
thing that follows another's rules included, and a kind of thing keeps its identity across a
rename. When the app's file does not load, every kind of thing anyone could reach after the change
counts. Going back is held the same way.

The records are counted where the app keeps them, whatever the kind of thing is called and
wherever its database is, up to ten thousand. Past that, or when they cannot be counted, the answer
still asks, about an unknown number. On a kind of thing with no records nothing is asked.

### Records sent to an outside address

An automation that emails record details to a fixed address nobody in the app owns opens those
records by another road, so it asks first, through every door: `sovrium op`, an AI tool connected
to the app, and a whole file written by hand. The answer names the address and counts the records
the automation reaches now. A change that runs on each new or changed record asks even when there
is none yet, since records are what it will send. Nothing asks when the email goes to an email
detail of the record, to an account of the app, or when the message quotes no detail of a record.
"Email my accountant every Monday" stays possible: it is asked once, with the address in front of
the person.

Only a few kinds of step are known to stay inside the app: working on records, loops, branches,
waits, data and date steps, an in-app notification, and an email or text whose every recipient is
exactly one plain address of an account, or the record's own email or phone detail. Any other step
that reads anything of the run (a web request, a webhook, code, a connection, an AI or browser step,
a signature, a call into an automation that sends outside) asks first, named by its kind and where
it goes. A recipient written any other way (several addresses in one value, a name with another
address) asks first. An automation that deletes records, seeds the app or removes an instance when
it runs asks first too, counting what it would delete now.

### Any change of what runs by itself

A whole file is written without asking only when every change it makes describes the app: its name
and description, its design, languages and glossary, its links, and its pages, forms and tables. Even
there, a table's webhooks, a page's scripts and anything that names an automation, an agent or a
connection do not count as describing. Any other change asks the person first. That includes an
automation, a reusable action, an agent, a connection, a variable, a notification channel, the way
people sign in, and any place the app gains later. Removing one of those asks too, and says what
stops. This holds through every door that writes a whole file, going back included.

The answer names what changed, then says what it found it doing by itself: what it sends outside and
to whom, what it deletes or changes in bulk, what starts it, and what cannot be read from here. Where
nothing was found, it says so, and still asks
([what the card says](edit-operations-card.md), `US-AI-EDIT-OPERATIONS-CARD`). A file that is unchanged once decoded, reformatted or
reordered at most, is written as before.

The operations an AI calls one change at a time keep the finer rule above, since they write only steps
they build themselves. An address they are given is exactly one mailbox or the record's own email
detail.

### What does not ask

- Imports, templates and "start from" flows the person runs, and edits to the file made outside
  Sovrium's tools that the running app reloads.
- Through the operations, an automation that only changes records when it runs: there, deletions ask.

Whether an address belongs to an account of the app is read when the file is written. What the assistant
was asked to remember lasts across requests until it is forgotten.

### Acceptance Criteria

| Spec ID    | Criterion                                                                                                                                                                                                                                                                                                                                                                                                       | Status |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-OP-067 | GIVEN three clients only signed-in members see, WHEN sovrium op asks to open the existing records to anyone, THEN it holds the change, counting them, and writes nothing: the file is unchanged                                                                                                                                                                                                                 | ✅     |
| CLI-OP-068 | GIVEN the same clients, WHEN the same change comes through the one app's stdio MCP, THEN it holds the same change, counting them, and writes nothing                                                                                                                                                                                                                                                            | ✅     |
| CLI-OP-069 | GIVEN the same clients in an app of the desktop's list, WHEN the same change comes through the several-apps MCP, THEN it holds the same change, counting them, and writes nothing                                                                                                                                                                                                                               | ✅     |
| CLI-OP-070 | GIVEN the same clients, WHEN a whole-file write opens the existing records to anyone, plainly or even acknowledged as a data loss, THEN it holds the write, counting them, and the file is unchanged                                                                                                                                                                                                            | ✅     |
| CLI-OP-071 | GIVEN a kind of thing whose name has capitals and spaces, holding three records, WHEN the terminal asks to let anyone see them, THEN the consent counts the three, never zero                                                                                                                                                                                                                                   | ✅     |
| CLI-OP-072 | GIVEN three clients in a database outside the app's folder, which the app runs on, WHEN the terminal set up like the app asks to let anyone see them, THEN the consent counts the three                                                                                                                                                                                                                         | ✅     |
| CLI-OP-073 | GIVEN an app whose database cannot be read, WHEN the terminal asks to let anyone see the clients, THEN it still needs the person's consent, about an unknown number, and the file is unchanged                                                                                                                                                                                                                  | ✅     |
| CLI-OP-074 | GIVEN an app that runs on a PostgreSQL server that is not answering, WHEN the terminal asks to let anyone see the clients, THEN it still needs the person's consent, about an unknown number, and the file is unchanged                                                                                                                                                                                         | ✅     |
| CLI-OP-075 | GIVEN employees anyone may see, their salary hidden for admins and two salaries recorded, WHEN the terminal asks for that hidden detail of a public kind of thing to be shown to anyone, THEN it asks before, counting the two, and the file is unchanged                                                                                                                                                       | ✅     |
| CLI-OP-076 | GIVEN three clients, WHEN the terminal asks to let anyone change them, then delete them, THEN both need the person's consent, counting them, nothing is written, and letting anyone add a client is done                                                                                                                                                                                                        | ✅     |
| CLI-OP-077 | GIVEN three clients only admins see, in an app anyone can sign up to, WHEN the terminal asks to let every signed-in person see them, THEN it needs the person's consent, counting the three, and the file is unchanged                                                                                                                                                                                          | ✅     |
| CLI-OP-078 | GIVEN three clients only admins see, in an app whose magic-link way in lets anyone sign up, WHEN the terminal asks to let every signed-in person see them, THEN it needs the person's consent, counting the three; with that way in shut to strangers it is done                                                                                                                                                | ✅     |
| CLI-OP-079 | GIVEN three clients only admins see, in an app anyone can sign up to as a member, WHEN the terminal asks to let the role people sign up with see them, THEN it asks before the existing records open, counting the three; where only admins make accounts it is done                                                                                                                                            | ✅     |
| CLI-OP-080 | GIVEN three clients only admins see, in an app a visitor may enter as a guest of the no-account way in, WHEN the terminal asks to let guests see them, THEN it counts the guest as anyone and needs the person's consent, counting the three                                                                                                                                                                    | ✅     |
| CLI-OP-081 | GIVEN three invoices and two quotes that follow the clients' rules, the quotes' own rule keeping them for admins, WHEN the terminal asks to let anyone see the clients, THEN the consent counts the records of the invoices and leaves out the quotes                                                                                                                                                           | ✅     |
| CLI-OP-082 | GIVEN three clients of a kind of thing written without a number, WHEN an AI tool writes the whole file numbering it, renaming it and letting anyone see it, THEN it holds the write, counting the three, and the file is unchanged                                                                                                                                                                              | ✅     |
| CLI-OP-083 | GIVEN three clients and the app's file left half written, WHEN an AI tool writes a whole file letting anyone see the clients, THEN it holds the write, counting the three, and the half-written file is unchanged                                                                                                                                                                                               | ✅     |
| CLI-OP-085 | GIVEN ten thousand clients, WHEN the terminal asks to let anyone see them, THEN the consent counts the ten thousand; with one more, it still asks, about an unknown number                                                                                                                                                                                                                                      | ✅     |
| CLI-OP-086 | GIVEN the app running on a database its settings in the folder do not name, WHEN the terminal asks to let anyone see the clients, THEN it still needs the person's consent, about an unknown number, and the file is unchanged                                                                                                                                                                                  | ✅     |
| CLI-OP-102 | GIVEN two sent invoices and one paid, WHEN sovrium op adds a Monday email of each sent invoice to the accountant's address, THEN it asks first, naming the address and counting the two invoices, and the file is unchanged                                                                                                                                                                                     | ✅     |
| CLI-OP-103 | GIVEN the same invoices, WHEN the same automation comes through the one app's stdio MCP, THEN it asks first, naming the address and counting the two, and writes nothing                                                                                                                                                                                                                                        | ✅     |
| CLI-OP-104 | GIVEN the same invoices, WHEN an AI tool writes a whole file adding that automation, plainly or acknowledged as a data loss, THEN it holds the write, naming the address and counting the two, and the file is unchanged                                                                                                                                                                                        | ✅     |
| CLI-OP-105 | GIVEN no invoice recorded yet, WHEN an email to the accountant's address on each new invoice is added, THEN it asks first, counting zero and naming the address, and writes nothing                                                                                                                                                                                                                             | ✅     |
| CLI-OP-203 | GIVEN no invoice recorded yet, WHEN the same email on each new invoice comes through the one app's stdio MCP, THEN it asks first, counting zero and naming the address, and writes nothing                                                                                                                                                                                                                      | ✅     |
| CLI-OP-206 | GIVEN sent invoices and an account of the app, WHEN an AI tool writes a whole file whose automation emails them to that account with the accountant in copy or hidden copy, or to the accountant written with a display name, THEN each write is held, counting the sent invoices and naming the accountant                                                                                                     | ✅     |
| CLI-OP-207 | GIVEN three invoices, WHEN an AI tool writes a whole file whose automation emails each new invoice to the accountant from inside one path of a branch, THEN the write is held, counting the three invoices                                                                                                                                                                                                      | ✅     |
| CLI-OP-208 | GIVEN three invoices, WHEN an AI tool writes a whole file whose automation sends each new invoice to an outside web address or texts it to a phone number, THEN each write is held, counting the three invoices and naming where they would go                                                                                                                                                                  | ✅     |
| CLI-OP-209 | GIVEN sent invoices, an account of the app, and anyone able to sign themselves up, WHEN an AI tool writes a whole file whose automation emails the sent invoices to that account, THEN the write is held, counting the sent invoices                                                                                                                                                                            | ✅     |
| CLI-OP-214 | GIVEN three invoices and an automation that emails the sent invoices outside, WHEN an AI tool writes a whole file adding a step that runs code with each new invoice, or one that calls that automation on each new invoice, THEN each write is held, counting the three invoices and naming the step                                                                                                           | ✅     |
| CLI-OP-215 | GIVEN sent invoices and an account of the app, WHEN an AI tool writes a whole file emailing them to that account written with a name and another address in the same value, THEN the write is held, naming the other address                                                                                                                                                                                    | ✅     |
| CLI-OP-216 | GIVEN two sent invoices and a paid one, WHEN an AI tool writes a whole file whose automation deletes the paid invoices every Monday, THEN the write is held, counting the one paid invoice                                                                                                                                                                                                                      | ✅     |
| CLI-OP-218 | GIVEN invoices and an automation that marks each new invoice as a draft, WHEN an AI tool writes a whole file adding an automation that only updates records, changing a step of the existing one, or adding a reusable action an automation uses, THEN each write is held, naming the automation, and the file is unchanged; a whole file that only renames a page, with every automation as it was, is written | ✅     |
| CLI-OP-219 | GIVEN three invoices, WHEN an AI tool writes a whole file whose automation uses a reusable action that emails each new invoice to the accountant, or changes only that reusable action, THEN each write is held, naming the accountant and the automation that uses it, and counting the three invoices                                                                                                         | ✅     |
| CLI-OP-220 | GIVEN three invoices, WHEN an AI tool writes a whole file whose automation calls an automation named only when it runs, THEN the write is held, saying it calls an automation that cannot be named from here                                                                                                                                                                                                    | ✅     |
| CLI-OP-221 | GIVEN three invoices, WHEN an AI tool writes a whole file whose automation emails the accountant a file the app stores, quoting no detail, or hands each new invoice to an AI agent, THEN each write is held, naming the accountant, and the agent step counting the three invoices                                                                                                                             | ✅     |
| CLI-OP-222 | GIVEN sent invoices and anyone able to sign themselves up, WHEN an AI tool writes a whole file whose automation notifies the people a new invoice names, THEN the write is held, counting the invoices the notifications would carry                                                                                                                                                                            | ✅     |
| CLI-OP-223 | GIVEN two sent invoices and a paid one, WHEN an AI tool writes a whole file whose automation deletes each invoice whose status is sent with the run, THEN the write is held about an unknown number of invoices, never none                                                                                                                                                                                     | ✅     |
| CLI-OP-224 | GIVEN invoices with their files, WHEN an AI tool writes a whole file whose automation deletes a file, updates every invoice at once, or bans an account when it runs, THEN each write is held, naming what the step deletes or changes                                                                                                                                                                          | ✅     |
| CLI-OP-228 | GIVEN three invoices, WHEN an AI tool writes a whole file adding an agent that emails clients every Monday, or giving outside reach to the agent an unchanged automation hands each new invoice to, THEN each write is held, naming the agent, and the file is unchanged                                                                                                                                        | ✅     |
| CLI-OP-229 | GIVEN three invoices, WHEN an AI tool writes a whole file adding a webhook that posts each new or changed invoice to an outside address, THEN the write is held, naming its host                                                                                                                                                                                                                                | ✅     |
| CLI-OP-230 | GIVEN a bank connection and a variable whose default is the accountant's address, WHEN an AI tool writes a whole file pointing the connection at another host, or changing that default, THEN each write is held, naming the connection or the variable and its new address                                                                                                                                     | ✅     |
| CLI-OP-231 | GIVEN an automation that adds an invoice when called, WHEN an AI tool writes a whole file adding a form that starts it, THEN the write is held, naming the automation it starts                                                                                                                                                                                                                                 | ✅     |
| CLI-OP-232 | GIVEN an automation that marks each new invoice as a draft, WHEN an AI tool writes a whole file without it, THEN the write is held, naming the automation that would stop                                                                                                                                                                                                                                       | ✅     |
| CLI-OP-233 | GIVEN invoice notifications shown in the app, WHEN an AI tool writes a whole file sending them by email too, THEN the write is held                                                                                                                                                                                                                                                                             | ✅     |
| CLI-OP-234 | GIVEN invoices, WHEN an AI asks to email each new invoice to an address built from the invoice's reference, THEN it is refused, offering an address or the record's email detail, and nothing is written                                                                                                                                                                                                        | ✅     |
| CLI-OP-235 | GIVEN three invoices, WHEN an AI tool writes a whole file whose recipient carries a line break and words of its own, whose web address is very long, or which adds forty automations and one that posts outside, THEN the answer quotes each without its line break, cut short, and still says what goes outside                                                                                                | ✅     |
| CLI-OP-106 | GIVEN three clients and an account of the app, WHEN each client is emailed at their own email detail, the account holder is told of new clients, and the accountant gets a reminder quoting no detail, THEN each is done without asking                                                                                                                                                                         | ✅     |
| CLI-OP-107 | GIVEN the app running on a database its settings here do not name, WHEN the Monday email of sent invoices to the accountant is added, THEN it asks about an unknown number, naming the address, and the file is unchanged                                                                                                                                                                                       | ✅     |
| CLI-OP-190 | GIVEN sent invoices, WHEN an automation would email them to an outside address, THEN the hold names the address and each detail the email carries                                                                                                                                                                                                                                                               | ✅     |

Withdrawn ([DEC-2174](../../decisions.md)): `CLI-OP-084`; the going back that would open records is held by `CLI-ASSIST-037`. The ids are not used again.

### Implementation References

- The hold: the guarded writer `src/cli/commands/mcp-config-write.ts` and its consent check
  `src/cli/commands/mcp-config-write-hold.ts`; who counts as anyone,
  `src/domain/models/app/record-exposure-service.ts`.
- The count: `src/cli/commands/app-prelude-record-counts.ts`.
