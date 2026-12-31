# Keep My Business's Words in My App

> **Feature Area**: App changes - the business's vocabulary, the root `glossary:` key
> **Role**: Business owner
> **E2E Specs**: `specs/ai/glossary.spec.ts`
> **Schema**: `src/domain/models/app/glossary/`
> **Companion Stories**: [the edit operations](./edit-operations.md) (`US-AI-EDIT-OPERATIONS`), whose `where_is` and `rename_label` read these words · DEC-1917 in [decisions.md](../../decisions.md)

## Context

A business has its own words. The owner says "customers", never "clients"; "a job" is what the
team calls a booking of three hours or more; "head of team" is the manager role. The screens can
carry one of those facts, a label, and nothing else: the word the owner uses when it is not the
one on screen, the word the business refuses, what a word means here. Each new conversation, and
each weaker AI, would start again from the names the app stores. The glossary is where those
words live, beside the app, so whichever AI the owner talks to answers in the owner's words and
finds things by them.

---

## US-AI-GLOSSARY: My app keeps my business's words, and my assistant uses them

**As a** business owner,
**I want to** have the words my business uses recorded in my app, with what they mean, what in the
app they stand for and the words we never use,
**so that** any assistant I talk to understands me and answers in my words, without me explaining
them again.

**Status**: `[x]` Complete

### What an entry says

Each entry is one word of the business: the `term`, as the business says it; what it means (`meaning`)
for this business, in a sentence or two; what it stands for in the app, at most one of a kind of
thing (`table`), a detail of it (`table` and `field`), a page or form (`page`) or a role (`role`),
always by the name the app stores, so a later rename never breaks it; and the words the business
does not use for it (`avoid`).

```yaml
glossary:
  - term: Customer
    meaning: Someone who has bought from us at least once
    table: clients
    avoid: [client]
  - term: Job
    meaning: A booking of three hours or more
    table: bookings
  - term: Head of team
    role: manager
```

The glossary changes what an assistant understands, never what a person using the app sees: no
page is relabelled by it, no rule reads it, no answer of the app depends on it. Changing what the
app shows is a rename.

Criteria: `APP-GLOSSARY-001`.

### The rules the business states sit beside its words

A business also says rules in passing: "we never send an invoice on a Sunday", "a quote is valid
for thirty days". The glossary keeps them too, as a rule entry: the `rule`, a sentence of at most
280 characters, and, when it is about one thing, what it is about (`table`, `field`, `page` or
`role`, the same way a word stands for something). An entry is a word or a rule, never both. A
rule about something the app does not have is refused like a word is, naming the nearest name.
Rules change what an assistant understands, never what the app does: no automation or permission
reads them. The assistant records both with the `remember` operation. Written as:

```text
glossary:
  - rule: We never send an invoice on a Sunday
    table: invoices
  - rule: A quote is valid for thirty days
```

Criteria: `APP-GLOSSARY-009`.

### A glossary that would mislead is refused

A word that stands for something the app does not have would send an assistant to a place that is
not there, so the app refuses it, the way it refuses any other name it cannot find: the message
names the word, what it points at, and the nearest name the app has. The same holds when a change
would remove something a word stands for. An entry that cannot be read one way is refused too: a
detail with no kind of thing, a word standing for two things, the same word recorded twice
(letter case and singular or plural ignored), a word the business avoids that is another entry's
word, or an entry that says nothing beyond its word.

In an app nobody signs in to there are no roles, so a word standing for a role is refused with
that reason.

Criteria: `APP-GLOSSARY-002`, `APP-GLOSSARY-003`, `APP-GLOSSARY-004`.

### My assistant finds things by my words

When the owner asks "where are the jobs?", the assistant finds the bookings: a search by a word of
the glossary, or by a word the business avoids, answers the place that word stands for, and says
it in the owner's words with what the word means, within the short answer every search gives. A
word standing for a role answers which role it is; a word standing for nothing in particular
answers its meaning. A name the app itself shows still finds what it names: the glossary adds
names, it never hides one.

A rename said in the owner's words reaches what those words stand for: "call the jobs missions"
renames the bookings, and the stored name, the data and the glossary entry all stay as they were.

Criteria: `APP-GLOSSARY-005`, `APP-GLOSSARY-006`, `APP-GLOSSARY-007`.

### An assistant reads the whole glossary in one small answer

An assistant that wants every word before a change reads the glossary on its own, through the
configuration read every assistant already has, without the rest of the app and without a new
tool to learn.

Criteria: `APP-GLOSSARY-008`.

### Acceptance Criteria

| Spec ID          | Criterion                                                                                                                                                                                                                                                                              | Status |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-GLOSSARY-001 | GIVEN clients and a glossary saying the business calls them customers and never clients, WHEN the app is checked and started, THEN it is valid, and a member reading the clients still sees them called Clients                                                                        | ✅     |
| APP-GLOSSARY-002 | GIVEN clients and invoices with a due date, WHEN a glossary word stands for a kind of thing, a detail, a page or a role the app does not have, THEN the app is refused, the message naming the word and the nearest name the app has                                                   | ✅     |
| APP-GLOSSARY-003 | GIVEN clients and invoices, WHEN a glossary entry names a detail with no kind of thing, stands for two things, repeats another word in another letter case or number, avoids another entry's word, or says nothing beyond its word, THEN each is refused                               | ✅     |
| APP-GLOSSARY-004 | GIVEN bookings in an app nobody signs in to, WHEN a glossary word stands for a role, THEN the app is refused because nobody signs in to it, and the same word standing for the bookings is valid                                                                                       | ✅     |
| APP-GLOSSARY-005 | GIVEN bookings shown on a page and a glossary calling them jobs, WHEN jobs are looked for, and when a word the business avoids is, THEN each answer names the bookings and their page, says the owner's word and its meaning, fits 500 bytes, and changes nothing                      | ✅     |
| APP-GLOSSARY-006 | GIVEN a glossary word standing for the manager role and one standing for nothing in particular, WHEN each is looked for, THEN the first answers which role it is and the second its meaning, with no place to open, and nothing is changed                                             | ✅     |
| APP-GLOSSARY-007 | GIVEN bookings and a glossary calling them jobs, WHEN the jobs are renamed missions, THEN the bookings are called Missions, their stored name and data stay, the glossary entry is unchanged and the app is still valid                                                                | ✅     |
| APP-GLOSSARY-008 | GIVEN an app with a glossary, WHEN an assistant reads the configuration at the glossary alone over MCP, THEN it receives every entry and nothing of the rest of the app                                                                                                                | ✅     |
| APP-GLOSSARY-009 | GIVEN the studio's glossary, WHEN it also holds a rule about the invoices and a rule about nothing in particular, THEN the app is valid; a rule about a kind of thing the app does not have is refused naming the nearest name, and an entry that is both a word and a rule is refused | ✅     |

### Implementation References

- The shape: `src/domain/models/app/glossary/glossary.ts`.
- The searches and renames that read it: `src/domain/models/app/edit-operation-find-plan-service.ts`.
