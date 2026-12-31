# `sovrium docs search`: find the page from the person's own words

> **Feature Area**: CLI — the in-binary manual, searched by an AI acting for a non-technical person
> **Schema**: none (the manual's section manifests in `src/docs/sections/` carry the keywords the search reads)
> **E2E Specs**: `specs/cli/docs-intent-search.spec.ts`
> **Decision**: DEC-1893 and DEC-1949 in [`decisions.md`](../../decisions.md)
> **Extends**: [`docs-command.md`](docs-command.md) (`CLI-DOCS-003`, `-025`, `-027`: search by a topic, a provider, an identifier)

---

## Overview

The person who builds a Sovrium app talks to an AI, and the weakest AI we design for is a 7B model running on the person's laptop (ADR-092 D4). That model does not know the manual. It passes the person's words, or something close to them, to `sovrium docs search`, reads what comes back, and opens the first address it is given. If the right page is not in the first answer, it guesses: it writes config from memory, or it tells the person Sovrium cannot do what they asked.

A topic (`llms`), a provider (`qonto`) and an identifier (`SOVRIUM_PREVIEW_TOKEN`) are matched as written. A request is a sentence, such as "send a reminder email when an invoice is overdue", and rarely the exact words a page uses. This story makes the search answer a request.

### What the search does

- **A request is matched word by word**, not as one phrase: its meaningful words, in any order, with the small words of a sentence (`a`, `the`, `when`, `my`) ignored.
- **Word forms match**: `invoices` finds `invoice`, `reminders` finds `reminder`, `booking` finds `bookings`. An English word-form rule, built into the binary; no dictionary download.
- **Business synonyms are declared beside the page they serve**, as words in that article's `keywords` in its section manifest (`src/docs/sections/`). `bookkeeper` finds the read-only accountant use case because that use case lists `bookkeeper` among its keywords. There is no synonym list anywhere else (DEC-1893 point 3).
- **A typo is corrected, and the correction is said.** A word the manual never uses, of 4 to 20 letters, that is one edit away from a word it does use, with the same first two letters, is read as that word: the rule the records search applies (DEC-1888 A3). The answer opens with `Did you mean "overdue invoice"?`, and the JSON carries it as `didYouMean`. A word the manual uses is never corrected, and a quoted phrase is never corrected. A correction is a guess, so it never makes a request easier to cover than the person made it: the corrected word still weighs what the word as typed weighs (a word no page uses, the heaviest kind), and only finding it on a page wins that weight back. A guess that lands on a word few pages use ("overdeu" read as "overdue") wins most of it back; a guess that lands on a word half the manual uses ("rain" read as "ran", "Rome" read as "role") wins little, so a request about something Sovrium does not do is not answered with a page just because one of its words is one letter from a common word.
- **A request in plain words ranks the use case first**; reference articles that also match follow it.
- **An exact option path, option name or environment variable ranks its own article first**: the article `sovrium docs config <path>` names as the owner.
- **A request the manual does not cover gets a plain answer**, not the nearest unrelated page: exit 1, `Nothing in the manual covers "<request>".`, and one line saying the manual is written in English, so a request in another language should be searched again in English words.
- **The answer fits the context budget**: at most 4,096 bytes on stdout, in Markdown and in JSON, whatever the request.
- **Offline and deterministic**, as all of `sovrium docs` is (`CLI-DOCS-013`, `-008`): no embedding model, no new dependency, no network call, no index file written; two runs of one binary give the same bytes.

### Bounds

- **One matcher.** `sovrium docs search` and an in-app agent's `manual.search` tool share one search (`src/application/use-cases/admin/docs-search.ts`), so they rank the same way. The agent tool keeps its own result count (5).
- **No score anyone must reproduce by hand.** The ranking may weigh where a word is found (title, keywords, the use case's request line, description, body), but ties are broken by address, so the order is a pure function of the binary and the request.
- **No new configuration key and no environment variable** (ADR-069 C1): how the manual is searched is the binary's own behaviour.
- **The manual stays English** (`--lang` other than `en` is refused, `CLI-DOCS-011`). A French request is not required to find the English page (DEC-1893 point 4).
- **Out of scope**: the docs search box of a site built with Sovrium (`nav.search`), the console's global search, records search. Each has its own story.

### The acceptance bar, and why it is held out

The behaviours above each have a spec built from a design example. Passing those does not prove the search answers requests nobody wrote down, so the story carries a bar measured over the **held-out list** in `specs/cli/docs-intent-search.spec.ts`:

| Requests                                     | Bar                                                                                        |
| -------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 30 requests in other words, one per use case | the right use case first for at least 24 (80 %), in the first three for at least 27 (90 %) |
| 5 option paths                               | the owning article first for all 5                                                         |
| 5 requests the manual does not cover         | the plain "nothing covers" answer for all 5                                                |
| all 40                                       | at most 4,096 bytes each                                                                   |

The list is read only to measure. No keyword, synonym or request line is added to the manual because a held-out request needs it; a held-out request that becomes a design example is replaced by a fresh one, never kept (DEC-1893 point 5).

---

## US-CLI-DOCS-INTENT-SEARCH: Find the Page From the Person's Words

**As a** developer or AI agent acting for a person who describes their business in their own words,
**I want to** pass that request to `sovrium docs search` and get the page that answers it first,
**so that** even a small local model reads the right use case or option instead of guessing, and is told plainly when the manual has nothing on it.

### Configuration

```bash
# The person's words, as the AI passes them
sovrium docs search "email a reminder for each overdue invoice"

# A typo is corrected and the correction is said
sovrium docs search "overdeu invoice"        # Did you mean "overdue invoice"?

# An exact name finds its own article first
sovrium docs search allowDestructive

# Nothing covers it: a plain answer, exit 1
sovrium docs search "book a flight to Rome"
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                        | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-DOCS-INTENT-SEARCH-001        | A request is matched word by word, in any order, so a request worded unlike any page still finds the use case that answers it first              | ✅     |
| CLI-DOCS-INTENT-SEARCH-002        | A plural or another form of a word finds the page written with its base form                                                                     | ✅     |
| CLI-DOCS-INTENT-SEARCH-003        | A word listed among an article's keywords finds that article first, so a business synonym is declared beside the page it serves                  | ✅     |
| CLI-DOCS-INTENT-SEARCH-004        | A misspelled word is read as the manual word one edit away and the answer says so; a known word and a quoted phrase are never corrected          | ✅     |
| CLI-DOCS-INTENT-SEARCH-005        | A request in plain words lists the use case before the reference articles that also match it                                                     | ✅     |
| CLI-DOCS-INTENT-SEARCH-006        | An exact option path or option name lists the article that documents that option first                                                           | ✅     |
| CLI-DOCS-INTENT-SEARCH-007        | A request the manual does not cover is answered plainly with nothing, never with an unrelated page, and the answer says the manual is in English | ✅     |
| CLI-DOCS-INTENT-SEARCH-008        | A request in French either finds the page that answers it or is answered with nothing, never with an unrelated page                              | ✅     |
| CLI-DOCS-INTENT-SEARCH-009        | An answer is at most 4,096 bytes in Markdown and in JSON, however broad the request                                                              | ✅     |
| CLI-DOCS-INTENT-SEARCH-010        | A request answers from an empty directory with no environment, the same bytes on every run                                                       | ✅     |
| CLI-DOCS-INTENT-SEARCH-011        | Every request sentence a use case lists finds that use case first                                                                                | ✅     |
| CLI-DOCS-INTENT-SEARCH-012        | Over requests kept apart from every design example, the right page comes first for at least four in five                                         | ⏳     |
| CLI-DOCS-INTENT-SEARCH-013        | A word the search corrected never makes a request easier to cover: a request about something else, one letter from a common word, finds nothing  | ✅     |
| CLI-DOCS-INTENT-SEARCH-REGRESSION | An AI passes a person's request and reads the page that answers it, offline                                                                      | ✅     |

### Implementation References

- **Search**: `src/application/use-cases/admin/docs-search.ts` (`searchDocs`, `renderSearchResults`), called from `src/cli/commands/docs-render.ts` (`answerSearch`) and from `src/application/use-cases/agents/manual-tools.ts`.
- **Words**: the engine's one tokenizer (`searchWords`, the records search's) cuts a request into words; the one-edit rule is DEC-1888 A3's.
- **Synonyms**: the `keywords` of each article in `src/docs/sections/*.ts`; a use case's request sentences stay in its body's "Use when the person asks" line.

---

## Coverage Summary

| User Story                | Title                                 | Spec Count            | Status |
| ------------------------- | ------------------------------------- | --------------------- | ------ |
| US-CLI-DOCS-INTENT-SEARCH | Find the Page From the Person's Words | 13 + 1 regression     | ⏳     |
| **Total**                 |                                       | **13 + 1 regression** |        |
