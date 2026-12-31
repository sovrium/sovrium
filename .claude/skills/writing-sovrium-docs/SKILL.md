---
name: writing-sovrium-docs
description: Use when writing, rewriting or reviewing any page of Sovrium's in-binary manual - a `*.docs.md` fragment, a `src/docs/**` article, a use case (`src/docs/use-cases/<slug>.md`), or a schema annotation such as `description`, `defaultNote` or `howTo`. Shapes each page for an AI reader with a small context window - intent line, operation, minimal config, flat constraints, live proof, related use cases - within the size targets, then runs the gates. Not for interface copy.
---

# Writing Sovrium docs

The manual is read by an AI acting for a non-technical person, and the reader to design for is a
small model with 8K to 32K tokens of context. This skill rewrites a page so that reader, given
this one article, knows what the person meant, what to call, what to write, what is refused and
how to check it worked.

**Authority.** [`docs/architecture/patterns/reference-prose.md`](../../../docs/architecture/patterns/reference-prose.md)
is the contract and wins any disagreement: the article shape (§2), the use-case shape (§2a), the
voice (§3) and the targets (§8). This skill is the procedure that applies it. Where a paragraph
goes and which commit carries it is in [`.claude/DOCS-SYNC.md`](../../DOCS-SYNC.md).

Supporting files:

- [`references/worked-examples.md`](references/worked-examples.md): pages of this manual
  rewritten to the contract, with their numbers before and after.

## When to use it

| Use it for | Not for |
| --- | --- |
| a `*.docs.md` fragment beside schema or CLI code | interface copy (labels, empty states, toasts): [`voice-and-microcopy.md`](../../../docs/architecture/patterns/voice-and-microcopy.md) |
| an article under `src/docs/{get-started,guides,operations}/` | user stories and acceptance criteria (`docs/user-stories/README.md`) |
| a use case, `src/docs/use-cases/<slug>.md` | the website's own pages, in its own repository |
| a schema annotation: `description`, `defaultNote`, `howTo`, `examples` | `docs/architecture/` and other internal docs |
| a review of a lane's manual delta before it merges | the shipped Agent Skills under `src/skills/` (their own shape; the voice rules apply) |

## The reader

A small model given one article does four things, in order: it matches the request against the
intent line, copies the first fence it finds, edits names in it, and stops at the first refusal it
cannot resolve from the page in front of it. It does not open a second article unless the first
names its address, and it does not infer a rule the page leaves out.

| Failure | What prevents it |
| --- | --- |
| It picks the wrong article, because the request uses business words and the page uses config words | the intent line, with the person's phrasings, first |
| It copies an example that does not decode, or decodes into something else | one minimal fence per article, decoded by `Docs Config Fence Drift` and by `sovrium validate` before it is published |
| It loops on a refusal it cannot explain ("Expected array, got object") | Constraints: the refusal with its trigger and its fix, one line |
| It reports success without checking | Prove it live: a command or an observable result, never "it should work" |
| It names an operation that does not dispatch | the Operation line says what ships, and only that |

## The article

The parts and their order are `reference-prose.md` §2; do not restate them here.

- **Intent line.** Two to five phrasings, each one sentence a person would type, in their words:
  "remind clients who have not paid", never "a cron automation over invoices". Take them from the
  templates' stories (`src/templates/*/template.yaml`), the library recipes' titles
  (`src/library/recipe/`), the import reports' unmapped features, and the persona stories. The first
  phrasing is the literal request the evals reuse: keep it one plain sentence.
- **Operation.** Name the one typed operation that makes the change, with the arguments that matter.
  While it does not dispatch, the section is one line, `No operation ships for this yet: edit the
  config below.` A use case has no Operation section. Never name a planned operation as callable.
- **Config.** The smallest fence that decodes alone: only the keys this article is about, the
  table it needs declared in the same fence, realistic names (`invoices`, `due_on`), flow style
  (`{ name: due_on, type: date }`) to save lines. Fields need no `id`. A comment on the key that
  matters beats a sentence after the fence. Run the fence through `sovrium validate` wrapped as
  `name: riverside-studio` plus the fence; the fence gate only catches unknown property names.
- **Constraints.** One fact per line, stated so the reader can act: `Refused: a 3-digit hex such as
  #fff. Write #ffffff.` A limit carries its number; a default says what the person sees under it.
- **Prove it live.** A command and what it prints, or a page and what it now shows:
  `` `sovrium automations test overdue-invoice-reminder --input run.json` sends one email per
  overdue invoice``. Prefer what you actually ran while writing the page.

## The use case

The parts and their order are `reference-prose.md` §2a.

- **Worth a use case**: a request people make in their own words (a template's storyline, a
  recipe, a phrase the manual search returned nothing for) that today's engine answers end to end.
  A request it cannot serve is not a use case: list it for the platform backlog instead.
- **Slug**: the request in kebab case, business nouns first, no config words:
  `overdue-invoice-reminder`, `only-managers-see-salaries`, never `cron-email-loop`.
- **What it means**: map each business word to its config spelling, in two or three lines: "An
  invoice is a record of `invoices`. Overdue: `status` is `Sent` and `due_on` is past."
- **Engine features**: one line per article the change relies on, its exact bold title (from the
  manifest, or `sovrium docs`), a colon, and the keys it contributes (`**Record Actions**: list
  with a filter`). Never restate the article; add its address only where the title is ambiguous.
- **When they say it's wrong**: the next two or three things the person says, quoted, each with the
  smallest change that answers it, as a key or a one-line fragment that decodes.
- **Size**: 2,048 bytes is tight. Spend it on the fence; cut adjectives before facts.

## The annotation

One sentence: what the option decides, in business words, then its default when there is one.
It must read alone as the Description cell of an option table AND as an operation argument's
description, so it never says "see above", "this" or "the field" without naming it.

- Before: `Whether to show it.` After: `Shows the column in the grid; hidden columns stay in Hide fields. Default: shown.`
- Put `description` BEFORE any `Schema.check`, or it reaches `app.json` unreliably.

## The sentence decision table

Ask of each sentence: would an AI acting for the person do something differently without it?

| The sentence is… | Do | Example from this manual |
| --- | --- | --- |
| the request in other words | keep, as an intent phrasing | "chase late payers" |
| what the change is | keep, in What it means or the opening line | "A status is a `single-select` field" |
| a refusal, a limit or a default | move to Constraints, with its fix | "A 3-digit hex such as `#fff` is refused; write `#ffffff`" |
| how to confirm it worked | move to Prove it live | "`/clients` shows one row per client" |
| true of another feature | cut, and name that article's bold title | "To freeze a field, see **Table Rules**" |
| history, rationale, engine internals | cut | "Introduced to replace the old `theme` key" |

## Procedure

1. **Read** the page end to end, and the stories its section manifest cites (the Behaviour block
   rendered after it).
2. **Measure** it: `bun run scripts/drift/check-docs-readability.ts --explain <path>` prints its
   bytes, its sections over target, its example and its intent line.
3. **Inventory** each sentence against the decision table.
4. **Rebuild** in the order of the contract. An article over its byte target is split along the
   requests it answers (a new article and its manifest row), never trimmed of its constraints.
5. **Check the facts moved, not lost.** Every refusal, limit and error message of the old page is
   in Constraints, in the Behaviour block, or deliberately cut. Put back any cut fact the reader
   could have acted on.
6. **Gates** (Self-check), then `bun run build:docs` and commit the regenerated payload with the
   fragment.
7. **Read it rendered** as the weakest reader would: `bun run src/cli/index.ts docs <section>/<slug>`.

## Self-check

```bash
bun run scripts/drift/check-docs-readability.ts --explain <path> # bytes, sections, example, intent line
bun run scripts/drift/check-docs-config-fences.ts                # every fence decodes
bun run scripts/drift/check-docs-cli-commands.ts                 # every `sovrium <cmd>` dispatches
bun run scripts/drift/check-docs-links.ts                        # links and bold titles resolve
bun run scripts/drift/check-docs-internal-references.ts          # no internal ids in public prose
bun run scripts/drift/check-spaced-em-dash.ts                    # no spaced em dash
bun run scripts/drift/check-layout.ts                            # the 200-line fragment, 100-line use-case ceilings
bun run build:docs                                               # regenerate the embedded manual
```

`Docs Config Fence Drift` skips any fence holding a `$ref`, so its green says nothing about that
example. Run it through `sovrium validate`: the fence that defines a template together with the one
that places it (alone, the second is refused as naming no template), and each included file on disk.

`Docs Readability` is a per-file ratchet: a rewrite must not raise any metric, and a file that
meets every target leaves the baseline. Never edit a checker or its baseline to pass; fix the
prose.

Before handing back, confirm:

- [ ] the intent line opens the article, with business phrasings
- [ ] only an operation that ships is named
- [ ] every fence decodes; the directive is still there; no hand-written option table
- [ ] constraints are flat lists, each refusal with its fix; no new `:::details` block
- [ ] the article stands alone: nothing requires reading another article first
- [ ] within its byte target, no section over 2 KB (or no rise against its record)
- [ ] no internal id, no id-shaped sample data, no real customer phrasing
- [ ] `build:docs` regenerated in the same commit
- [ ] a new or moved `section`, `order` or slug is named in the report, for the website's French twin

## Common mistakes

From the first thirty use cases (`src/docs/use-cases/`), each caught by `sovrium validate` or a live run:

- **A component type that reads right but does not exist** (`type: section`). Use `container` with
  `element: section`; the validator lists every type.
- **One filter grammar for every place.** A view's `filters` takes `{ and: [...] }` with `equals`;
  a page `dataSource.filter` takes a list with `eq`, `gte`; an automation `filter` takes
  `conditions`. Copy the grammar from the article of the place you write in.
- **A relative date that is not a token** (`$startOfYear`). Use one the article lists
  (`$today-52w`, `$startOfMonth`).
- **A link the engine drops**: a button `href` that is a `mailto:` address. Point at a page.
- **A standalone form question for a file you want on the record.** It writes no column; bind a
  `table-field` question to an attachment field.
- **A guessed bold title** ("Schedule Triggers" for **Webhook & Cron Triggers**). Copy titles
  from the manifest.
- **A size target met by cutting facts.** Cut prose and use flow style in the fence instead.
