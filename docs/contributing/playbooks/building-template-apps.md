# Building template apps

> Generated from [`.claude/skills/building-template-apps/SKILL.md`](../../../.claude/skills/building-template-apps/SKILL.md) by `bun run build:agent-instructions`. Do not edit this copy: change the source, then run that command.
>
> **When**: You build, polish or check a demo template.
>
> A hook runs in Claude Code only: [guards](../guards.md) gives the command that checks the same thing.
>
> An agent named here is a role: its prompt is `.claude/agents/<name>.md`. Without subagents, play one role at a time.

A template is a declarative Sovrium app that ships inside the binary and is copied as it is into
every app scaffolded from it. Most are generated from sources. A template is an original app for one
job, built from what several tools of a category have in common, and named for that job. This playbook is
the procedure for steps 1 and 5 of the surface loop on a template, and for the study that may come
before.

**Everything needed to change a template is in the repository**: the template and its overlay, its
stories (`stories.md`) and its specs. A **category study** is written once, as working notes, before a
new template is built (§6); no other step below reads one. Traps already paid for:
[`references/gotchas.md`](../../../.claude/skills/building-template-apps/references/gotchas.md).

Read on demand, never restated here: the generator's contract,
`scripts/build/template-sources/README.md`; the template method (naming, category study, coverage,
ready-to-use bar, spec conventions), `docs/user-stories/template-apps/README.md`; booting, the [app-preview](app-preview.md) playbook.

## Live context

Run `git ls-tree --name-only HEAD:scripts/build/template-sources/overlays`.

Those are the generated templates (read from the committed HEAD of the session's checkout, which
for a lane is the primary one: re-list in your worktree if your branch adds or removes one). Every other directory
under `src/templates/` is hand-written; today that is `hello-world` alone (`handWritten` in
`scripts/build/template-sources/catalog.yaml`).

## The binding lines, as checks

These bind on every run and stand in the agent prompt; they are repeated here where they apply.

- [ ] Edited the overlay or the archetype, never `src/templates/<slug>/` of a generated template.
- [ ] Every change expressed through the four keys (`design`, `design.components`, `classes`,
  `className`), `pages` and `$t:` keys, in shadcn's names and anatomy ([shadcn-design](../../../.claude/skills/shadcn-design/SKILL.md) skill).
- [ ] No loading, refresh, cache or navigation key; no new automation used as a read model
  (`docs/contributing/rules/data-loading.md`).
- [ ] A capability the config cannot express went to `product-specs-architect`; a missing
  `AppSchema` option stopped the loop for sign-off.
- [ ] `stories.md` and `specs/templates/<slug>/` untouched by you: they are
  `product-specs-architect`'s.

## 1. Find the file to edit

| What you are changing | Edit | Never |
|---|---|---|
| A generated template's config, seed, public files or pages | `overlays/<slug>/tree/**` under `scripts/build/template-sources/`; the overlay's file wins whole over the archetype's, so to change one line of an archetype file the overlay carries the whole file | `src/templates/<slug>/`: the next `build:templates` overwrites it |
| Something every template of an archetype shares | `archetypes/<archetype>/tree/**` there. List the overlays that do NOT override that file first: they all change | a copy per template |
| The template's manifest (title, tagline, intro, glance, assistant, what's inside, what to try, env entries) | `overlays/<slug>/template.yaml` (copied verbatim, no substitution) | a scaffold file |
| The catalogue row (order, category, `headless`) | `catalog.yaml` and the overlay's `overlay.yaml` | `src/templates/catalog.json` (generated) |
| `hello-world` | `src/templates/hello-world/` directly, and its `handWritten` row | — |
| The scaffold's `CLAUDE.md`, `.env.example`, `public/README.md` | the template's `template.yaml` for its own wording; the renderer under `src/cli/commands/init/` for every template at once, which is `spec-implementer`'s | a wrapper file checked into a template: CLI-EXAMPLES-009 refuses it |
| `DESIGN.md`, `PRODUCT.md`, `.impeccable/` of a template | nothing: `bun run build:template-design-records` writes them | a hand edit |
| An installed library block (`library/block/*.yaml`) | `sovrium library add` again, or a finding against the block | a hand edit that drifts the copy |
| The design records | `docs/user-stories/template-apps/<slug>/README.md` and `design/design.yaml`, where they exist (yours, as `docs(templates):` commits) | `stories.md` (not yours) |

## 2. Step 1 on a template

A template is an **original app for a job**. It takes from its category the jobs, the features most
tools share and the problems people report, and never a tool's screens, layout or wording: a template
that looks like one product serves only the people who come from it (the README's "The category study"
wins any disagreement with this section).

1. **Start from the core jobs**: the five to seven things its user does every day or every week. They
   are the first line of the acceptance list (§7), and each works with no dead end before you build
   anything else. Read them from the template's `stories.md`: the storyline, then one story per core
   job, then the rest by area. Where the stories after the storyline go area by area
   only (`inventory`), draw the jobs from the storyline.
2. **Design it from Sovrium's own parts**, for the template's fictional business (the app's `name:`
   and `template.yaml`; a new template invents its own, distinct from the others): shadcn's blocks and
   anatomy ([shadcn-design](../../../.claude/skills/shadcn-design/SKILL.md) skill), the shell and conventions the other templates share, and the
   template's own vocabulary. Nothing is taken from any tool: no layout, wording, icon, colour,
   illustration, empty-state copy or onboarding text. Generic industry words (grid, board, form,
   workflow) are fine; a tool's coined terms ("Zap", "Teamspace", "Base" or "Interface" as product
   nouns) are never labels, and neither are the words of the engine (table, record, field, schema,
   webhook): say what the thing is to its user, a contact, an invoice, a step.
3. **Boot it** ([app-preview](app-preview.md) playbook): `bun run app:template <slug>`, signed in as the printed admin, on the
   demo data; once more with `--no-seed` to judge the empty states; and once on **imported data** as
   soon as an import feeds the template: many rows, empty fields, duplicates, long text, accents, custom fields. A page that holds
   on the demo alone does not hold.
4. **Iterate live** in the overlay, regenerating (§4, first command) after each edit so the preview
   reads the generated tree. Check it job by job, at 375, 768 and 1280 px: each job of your list
   can be done, start to finish, in the template's own words, in English and in French
   (`voice-and-microcopy.md`). Never check it against how a tool looks, and never open a tool beside
   it to compare.
5. **No vendor's name, always**: not in the slug, the title, the tagline, the catalogue text, a
   gallery label, `app.yaml`, `config/**` or `seed/**`; and never a tool's logo, wordmark, palette,
   icon set, illustrations or copy. A tool is named as an **import fact only**: `importFrom` and the
   "Coming from" steps of `template.yaml` (`migrate`, one complete entry per tool). Never "clone",
   "copy of", "same as" or "just like" beside a tool's name: `Competitor Name Drift` refuses them.
6. **No figure about coverage or parity**, anywhere in the template, its catalogue row or a commit.
   What a reader gets is the template's **own feature list**, written from what its files do.

## 3. The rules for text a stranger reads

`src/templates/` is copied as it is into every scaffolded app, and a stranger reads it first. In every
file of the tree you change (comments, seed text, manifest, READMEs):

- no `DEC-`, `GD-`, `US-`, `APP-` or `ADR-` id, and no three-segment upper-case token;
- no customer or partner name; a vendor's name only as an import fact (§2, step 5);
- every e-mail and web address in the demo data ends in a reserved domain (`.example`), every phone
  number sits in a range a regulator reserves for fiction, and no image carries metadata: the
  `Public Content` gate says which ranges and how to list a finding
  (`bun run scripts/drift/check-public-content.ts --explain <rule>`);
- every comment is teaching text: the WHY for someone building their own app, never a citation of a
  study, a board, a round, a date, a `src/` path or an internal plan;
- nothing copied as-is from `docs/user-stories/template-apps/`: that text is written for whoever changes
  the template, not for whoever uses it.

## 4. Before every commit: regenerate, validate, check

Run from your worktree, in this order:

```bash
bun run build:templates                      # overlays → src/templates/ + catalog.json (skip for hello-world)
bun run build:template-design-records        # each template's DESIGN.md, PRODUCT.md, .impeccable/
bun run scripts/build/generate-embedded-static-assets.ts && bun run build:css-assets
bun run src/cli/index.ts validate src/templates/<slug>/app.yaml
```

The binary embeds the templates and the CSS corpus harvests their classes: skipping the third line
fails `Generated Assets Drift`. Then the single-file specs that guard the bundle, each run alone
(`bun test:e2e -- <file>`), when your change could reach them:

| Spec | Guards |
|---|---|
| `specs/cli/template-claude-bundle.spec.ts` | no agents or skills checked in; what the generated `CLAUDE.md` must name; the shared tail identical across templates; explicit field ids (a new field takes the next free id, never a renumber) |
| `specs/cli/code-examples.spec.ts` (CLI-EXAMPLES-009) | every template directory is config-only; `src/templates/README.md` lists every template |
| `specs/cli/templates-command.spec.ts` | `sovrium templates` lists every slug, in catalogue order, with the right `headless` flag |
| `specs/cli/commands/init-template-bundle.spec.ts` | a scaffold copies the tree verbatim and adds only the generated files; `template.yaml` never reaches it |

Read each spec's current assertions rather than trusting this table's summary. The template's own
`specs/templates/<slug>/` run single-file too. Finally `git status`: nothing under a template's
`.sovrium/` or `public/sovrium-search/`, and every regenerated file is staged with its source.

## 5. Commits

- `src/templates/` is a product path. `chore(templates):` is the default; `fix(templates):` only
  when a template is broken for its users (it reaches the public changelog); never `feat:`.
- The overlay sources (`scripts/build/`, also a product path) commit together with their generated
  output.
- Design records under `docs/user-stories/template-apps/` are `docs(templates):`, always a separate
  commit: never `src/` with `docs/`, `scripts/` (other than the template sources) or `.claude/`.
- A product-path commit's message is for a stranger: no internal ids, no customer names.

## 6. Study mode (the scout)

For whoever prepares a new template and writes its category study:

- **One study covers three to five tools of one category.** It is a working note, `study.md`, in the
  folder `bun run template:new <slug> … --out <folder>` laid for the template outside this repository
  (your brief gives its path, or lay it yourself), and it is no part of the change. Write nothing under
  `src/` or `docs/`. The sections, their order and the completeness bar are
  in the README ("The category study").
- It records what the tools let a person DO (jobs, objects, views, flows), what most of them share, and
  what people complain about. It is never a specification to copy: no layout to match, no copy to lift.
- **Public sources only, never signed in**: marketing, help and developer pages, public template
  galleries, public forums and feature-request boards. No account, no trial, no customer's workspace,
  even when a session happens to be open in the browser.
- **At the pace of a person**: signed out, a page at a time, no bulk collection. Read a page's
  conditions of use first and record them in §0. A page that asks for a sign-in, shows a captcha or
  refuses you is listed as unread; you never look for a way round it.
- **Problems users report (§9)**: in your own words, with the rough frequency of the README's scale.
  Never a quote, a person's name or a link to one person's message.
- A browser your tool drives reads public pages, serially, one
  tool at a time. A build lane never loads the Chrome tools.
- **No screenshot.** §2 describes its screens in words; nothing is captured.
- What public sources do not settle is an open question (§13), never a guess.

## 7. Step 5: the acceptance list

A template is **done** when every line holds, verified by you on the running build:

- [ ] Validates, and boots with and without its demo data.
- [ ] Every core job can be done, start to finish, with no dead end, checked one by one, on the demo
  and on imported data. Then the other jobs of its stories. Likeness to a tool is never a criterion.
- [ ] No technical word on screen, in English or in French.
- [ ] Every list can add, edit and remove, for the roles meant to.
- [ ] Empty states say what the page is and the one next action, in the template's own words;
  errors say what failed and how to recover.
- [ ] What needs an outside account is useful before it is connected, and shows one step to connect.
- [ ] The sample data teaches the app and is removed in one action. When the engine cannot do it yet,
  name the gap in your report; do not tick the line.
- [ ] The import proof ("my data lands") is pinned by a spec.
- [ ] No vendor's name outside the import facts, no figure shown (§2, steps 5 and 6), and the rules
  for text a stranger reads held (§3).
- [ ] Regeneration chain run, drift gates green, design records regenerated (§4).
- [ ] Stories, specs and the accessibility (RGAA) row delivered by their owner.
- [ ] Checked at 375, 768 and 1280 px, light and dark, WCAG 2.1 AA.
- [ ] When a read, an island, a write or navigation changed: `bun run perf:check --counts --shape
  <name> --wait` recorded.

**Done is not ready.** A template is **ready** once it has passed the README's ready-to-use bar: the
realistic import, the ten standard requests on every AI route, and three to five people who are not
technical doing the whole journey alone. Run its checks 1 to 11 live when your brief asks for the bar,
and report each with its proof, failures included. The ready mark is the maintainer's to give.

The pixel-parity harness under `scripts/harness/console-capture/` ("Template mode" in its README)
compares the starter, `hello-world`, with its design boards. It runs only as a regression guard when
asked, and its reports are never committed. No other template is scored in pixels.
