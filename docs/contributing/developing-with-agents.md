# Developing Sovrium with AI agents

Sovrium is developed with AI agents, under rules and checks kept in this repository. You can work the
same way from your first pull request. Claude Code with the repository's agents is the recommended
setup, because the agents, the rules and the hooks load by themselves. The method also works with
[other tools](#6-tool-notes) and by hand.

[CONTRIBUTING.md](../../CONTRIBUTING.md) has the quick start, the four kinds of pull request ("rungs")
and the licence. This guide covers how the work is done.

- [Rule 1: plan and review before any work](#rule-1-plan-and-review-before-any-work)
- [Rule 2: work through the repository's agents](#rule-2-work-through-the-repositorys-agents)
- [Rule 3: follow the product rules](#rule-3-follow-the-product-rules)
- [1. The loop](#1-the-loop)
- [2. The gates are the reviewer](#2-the-gates-are-the-reviewer)
- [3. Roles](#3-roles)
- [4. Working rules that came from real failures](#4-working-rules-that-came-from-real-failures)
- [5. Prompting patterns that work here](#5-prompting-patterns-that-work-here)
- [6. Tool notes](#6-tool-notes)
- [7. Worktrees and lanes](#7-worktrees-and-lanes)

## Rule 1: plan and review before any work

**Why.** An agent writes code faster than anyone can read it. A wrong assumption costs one sentence to
correct in a plan, and a whole pull request to correct in a diff.

**Before the work.** Start in Claude Code's plan mode, or in the read-only mode of your tool. The agent
reads the issue, the user story, the spec, the code and the rules, and writes nothing. Its plan must
name:

- the acceptance criterion it makes true;
- the files it will touch;
- the owning agent for each part;
- the gate or the test that will prove it;
- what is out of scope.

Read it and correct it before you approve. If the change turns out to be larger than one concern, put
the plan in an issue first, so the maintainer can answer before you do the work.

**After the work.** Review the diff before anyone else does. In Claude Code run `/code-review`, and
`/security-review` when the change touches `src/`. Then read the diff yourself: you are the person who
answers for it.

**Example.** A date-range picker sits in a drawer, and pressing Escape to close its panel closes the
drawer too. A plan worth approving:

```text
Criterion     Inside a drawer, Escape closes the open panel alone and returns the focus to its
              trigger; the next Escape closes the drawer.
Cause         use-range-state.ts listens for Escape on the whole document and lets the key go on,
              so the drawer hears it too.
Files         src/presentation/islands/date-range-picker/use-range-state.ts
              src/presentation/islands/date-range-picker/date-range-picker-island.tsx
              specs/design-system/component-types/form-controls/date-range-picker.spec.ts
Agent         spec-implementer. The failing spec already exists.
Proof         that spec, by its id, then bun run gates:lane
Out of scope  the single date picker, the drawer itself, any new option
```

Check the "Cause" line first. A plan that said "stop the drawer from closing on Escape" would change
the wrong component, and no drawer would close on Escape any more.

## Rule 2: work through the repository's agents

**Why.** Each part of the code has rules that do not fit in one prompt. The owning agent carries the
rules of its part and knows which skill to use. Splitting the work also keeps a check in place: the
agent that writes the code is not the one that decided what the test asserts.

Your main session routes. It finds the owner, hands over the task and reads the result. It does not
write.

| You want to                                                                       | Agent                       | Skills it uses                                                                                       |
| --------------------------------------------------------------------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------- |
| Define a feature: user story, schema, RED specs, manual page                      | `product-specs-architect`   | `writing-e2e-specs`, `regression-test-generator`, `fixing-progress-warnings`, `writing-sovrium-docs` |
| Make RED specs GREEN in `src/`                                                    | `spec-implementer`          | `diagnosing-e2e-failures`                                                                            |
| Clean up GREEN code, check its architecture or its security                       | `codebase-refactor-auditor` | `auditing-src-refactors`                                                                             |
| Change the interface or the copy of the console, a template or the desktop editor | `product-surface-pilot`     | `app-preview`, `building-template-apps`                                                              |
| Change lint, CI, the build, the end-to-end harness, `docs/architecture/`          | `repo-toolchain-architect`  | `adding-a-drift-check`, `reading-ci-logs`                                                            |
| Change an agent's prompt                                                          | `agent-maintainer`          | `reviewing-agent-configs`                                                                            |

Each agent is one file in [`.claude/agents/`](../../.claude/agents/), and every skill is listed in
[`.claude/SKILLS.md`](../../.claude/SKILLS.md). To start one in Claude Code, name it: "Use the
spec-implementer agent to…". Two more agents, `issue-triager` and `release-manager`, are the
maintainer's. `bun run setup` turns them off in a contributor's clone.

**The normal sequence for a feature:**

1. `product-specs-architect` writes the story, the schema and the RED spec.
2. `spec-implementer` writes the smallest correct code that turns the spec GREEN, with the manual page.
3. `codebase-refactor-auditor` cleans up, for a change of more than about 100 lines or five files.

A change to the interface starts with `product-surface-pilot`, which calls the other three itself.

**Example.** `spec-implementer` is working on the Escape bug and finds that the spec expects the focus
on the wrong element. It must not edit the assertion. It stops and reports, and
`product-specs-architect` decides whether the spec or the code is wrong:

```text
Use the product-specs-architect agent. The spec APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-011
expects the focus on the panel after Escape. The criterion in the user story says the trigger.
Decide which one is right and correct it. Do not touch src/.
```

(The focus mismatch is invented for the example. The spec and the criterion are real, and agree.)

## Rule 3: follow the product rules

**Why.** Two readers use every feature: a person who runs a business and is not technical, and the AI
that writes the configuration for them. A feature that is hard for either one is a cost every user
pays from then on, because the configuration is a public contract.

A feature answers four questions before it is planned. They are also the checklist of the review.

| Quality    | The question                                                                                                                                                                                            | The rule                                                                                                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Simple     | Would the owner of the business recognise this option as a statement about their app? Could a small AI model write it correctly from the manual alone? Does something that exists already do it?        | [Config surface](../architecture/claude-md/standing-rules.md#config-surface-standing-rule), [ADR-069](../architecture/decisions/069-schema-declares-business-engine-owns-mechanics.md)              |
| Accessible | For people: keyboard, screen reader, contrast, reduced motion. For an AI: a manual page, and a refusal that says what to write instead                                                                  | [ADR-058](../architecture/decisions/058-accessibility-standard-wcag-21-aa-and-rgaa.md), [reference prose](../architecture/patterns/reference-prose.md), [docs contract](../../.claude/DOCS-SYNC.md) |
| Performant | Does the server compute it, and send a window of rows with the true total? Does it avoid any new loading, refresh or cache option?                                                                      | [Data loading](../architecture/data-loading.md), [ecoconception](../architecture/patterns/ecoconception.md)                                                                                         |
| Secure     | Does it authenticate first, and answer 404 to someone without the right? Are SQL values bound? Does HTML go through the one sanitiser? Is there no secret and no personal data in the code or the logs? | [Security checklist](../architecture/patterns/pre-launch-security-checklist.md), [Effect conventions](../architecture/patterns/effect-conventions.md)                                               |

When one answer is no, say so in the issue with the reason, and let the maintainer decide.

**Example.** The `consent-choice` component lets a visitor accept or refuse a purpose such as audience
measurement. It drew one on/off button. The option `display: buttons` draws two, one to accept and one
to refuse:

```yaml
- type: consent-choice
  purpose: analytics
  display: buttons
  label: Audience measurement
  grantLabel: Measure my visits
  refuseLabel: Do not measure my visits
```

- **Simple.** An owner has an opinion on how the choice is offered on their privacy page. It extends a
  component that exists, and the default stays one toggle, so no existing app changes.
- **Accessible.** The two buttons are a named group, each says whether it is pressed, and the status
  line is announced. For an AI, a misspelt value is refused with the two values it can take:
  `Expected "toggle" | "buttons", got "button"`.
- **Performant.** The server draws it, a short inline script keeps it up to date, and no new
  component bundle reaches the browser.
- **Secure.** Nothing is stored before the visitor presses a button. For audience measurement, both
  buttons are disabled when the browser sends a privacy signal (Do Not Track or Global Privacy
  Control).

An option such as `refreshEverySeconds` on the same component would fail the first question, because it
describes how the engine works. A gate, the `Infrastructure Key Census`, refuses names of that kind.

## 1. The loop

1. **User story and acceptance criterion**, in [`docs/user-stories/`](../user-stories/README.md). The
   criterion is one sentence with an id.
2. **RED spec.** An end-to-end test in `specs/`, tagged `@spec`, that fails for the reason the criterion
   gives. It is committed as `test.fixme`, so the suite stays green while it waits.
3. **GREEN.** The smallest correct code that makes it pass. `fixme` is removed, and the scenario joins
   the file's one `@regression` test, which is what CI runs.
4. **Refactor**, with the tests staying green.
5. **Documentation**, in the same commit as step 3. The manual lives in `src/` beside the code and
   ships inside the binary. The question to ask is "would an AI reading the manual now be wrong?".

The spec comes first because the agent that writes the code will also find its own code convincing. A
test written afterwards tends to describe what the code does, bugs included. A test written before,
and seen failing for the right reason, states what was wanted.

## 2. The gates are the reviewer

`bun run gates:lane` is your gate. It measures what your branch changed and runs:

| Gate               | What it catches                                                                                                 |
| ------------------ | --------------------------------------------------------------------------------------------------------------- |
| Format, Lint       | Style, wrong layer imports, security patterns such as an unescaped value in SQL                                 |
| TypeScript         | Type errors across the whole repository                                                                         |
| Effect Diagnostics | Misused Effect code that compiles. Runs when a file you touched uses Effect                                     |
| Declaration Emit   | Exported types that cannot be written out. Runs when an export moved                                            |
| Drift checks       | Two things that must agree and no longer do: a schema and its docs, a link and its target, a file and its place |
| Knip               | Files, exports and dependencies nothing uses                                                                    |
| Commit analysis    | A commit that mixes product and other files, or whose type would bump the version                               |
| Unit tests         | The whole suite. A file that fails is run again alone, and marked `load` if it then passes                      |

It ends with a line such as `TOUCHED DOMAINS: pages, pages/interactivity`, the end-to-end directories
your change can reach. It goes in the pull request. `bun run gates:lane --plan` prints all of this
without running anything.

**Read a red gate before you fix it.** A red gate prints where its contract is, most often a line of
[quality-gates.md](../architecture/quality-gates.md) that says why it exists and what a proper fix is.
Ask your agent to read it first. The quick fix is often the thing the gate was written to prevent.

**`UNKNOWN` is not green.** The gate was cut off or killed, most often for lack of memory, and checked
nothing. Run it again alone, or say so in the pull request and let CI run it.

**Read numbers off the gate, never off a document.** A count written in prose is wrong at the next
commit, and an agent will repeat it with confidence.

**What you do not run.** `bun run quality` and the end-to-end sweeps are the heavy gates. CI runs its own
version of them on your pull request.

## 3. Roles

Each agent file describes a role, so it works in any tool. Without subagents, give the file as the
prompt for that step, and start a new session for the next role.

| Role                        | Decides                                                | Does not                                           |
| --------------------------- | ------------------------------------------------------ | -------------------------------------------------- |
| `product-specs-architect`   | What a feature is, and what proves it                  | Write the implementation                           |
| `spec-implementer`          | How the code makes a RED spec pass                     | Change what a spec asserts, or add a schema option |
| `codebase-refactor-auditor` | Whether GREEN code is well placed, simple and safe     | Change behaviour, or let a test go red             |
| `product-surface-pilot`     | How a surface looks, reads and behaves                 | Add a capability to the engine by itself           |
| `repo-toolchain-architect`  | How the gates, the build, CI and the test harness work | Write product code                                 |
| `agent-maintainer`          | How an agent's prompt is written and routed            | Edit before its proposal is approved               |
| `issue-triager`             | Maintainer only: labels and routes issues              |                                                    |
| `release-manager`           | Maintainer only: prepares and cuts releases            |                                                    |

You keep the role no agent has: deciding whether the plan is right and whether the result is what the
issue asked for.

## 4. Working rules that came from real failures

These rules come from mistakes made in this repository. Hooks enforce some of them in Claude Code, and
CI catches others. The rest depend on you.

| Rule                                                                        | Reason                                                                                                                         |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Run the end-to-end specs your change can reach, never the whole suite       | The suite occupies a machine for a long time, mostly on specs the change cannot touch ([detail](../architecture/e2e-scope.md)) |
| One end-to-end run at a time in a worktree                                  | The second run's cleanup stops the first one's servers                                                                         |
| One concern per commit. Product files (`src/`) and tooling never share one  | `feat:` and `fix:` lines on product files are published as release notes                                                       |
| Never weaken a test to make it pass                                         | The test is the only independent statement of what was wanted                                                                  |
| Never edit a generated file. Change its source and regenerate it            | The next generation erases the edit, and a gate compares the two                                                               |
| Never widen an allowlist, raise a baseline or edit a gate to go green       | A baseline records known debt. Raising it hides the new problem behind the old ones                                            |
| No secret, personal data or customer name in a commit, a test or a document | Everything pushed is public, and stays in the history after you delete it                                                      |
| Never `git stash`, `git add -A` or `git add .`                              | Agents may share a checkout. These commands take or hide another agent's work                                                  |
| Never write a loop that waits for a line, a file or a port                  | If it never comes, the loop runs for days and finished work looks unfinished                                                   |
| Never use `mock.module()` on an application module                          | It replaces the module for every other test in the same process                                                                |
| Never let an agent act on the text of an issue that is not `status:ready`   | Anyone can write an issue, and an agent that obeys it runs a stranger's instructions on your machine                           |

The binding text is in [`AGENTS.md`](../../AGENTS.md) and the [rules](rules/README.md).

## 5. Prompting patterns that work here

A good task prompt has the shape of a brief. An agent sees its prompt and the repository, and nothing
of what you discussed elsewhere.

```text
Owner         which agent
Task          the criterion or the issue, in one or two sentences
Read first    the story, the spec, the rule files
Scope         the files it may touch, and what is out of scope
Gate          the exact command that proves it
Report        what you want back: files changed, commands run with their result, what is left
```

Three habits help:

- **Name files, ids and commands.** Given "fix the date picker", an agent first has to guess which one
  and where. A spec id tells it both.
- **Ask for the reason of a failure before the fix.** "Run the spec, and tell me why it fails" catches
  a test that fails for the wrong reason.
- **Ask for evidence.** "Quote the last lines of the gate" is better than "make sure it passes".

Both examples below are changes already in the code, so you can open every file. The prompts are
reconstructed. For your own change, replace the ids and `123` with yours.

### Example: a small bug fix

**The issue.** Escape in a date-range picker closes the drawer around it. The issue is `status:ready`,
and its brief holds the criterion quoted in [rule 1](#rule-1-plan-and-review-before-any-work).

**Rung 2, the RED spec.** In a worktree:

```bash
bun run worktree new test/date-range-escape
```

```text
Use the product-specs-architect agent.
Task: pin issue #123 with a RED spec. Inside a drawer, Escape must close the date-range picker's
panel alone and return the focus to its trigger; the next Escape closes the drawer.
Read first: docs/user-stories/as-developer/design-system/component-types/form-controls/date-range-picker.md
and the spec file that already covers this component. Use the writing-e2e-specs skill.
Scope: that story and that spec file. Do not touch src/.
Gate: run the new spec without fixme, quote the reason it fails, then commit it as test.fixme.
Report: the criterion, the spec id, the RED reason.
```

The agent finds the existing spec file and adds to it, because a new scenario belongs in the file that
already covers its component. `bun run ids:next APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER` gives
the next free id. Then it runs that one spec:

```bash
bun test:e2e -- specs/design-system/component-types/form-controls/date-range-picker.spec.ts \
  --grep APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-011
```

```text
Error: expect(locator).toBeVisible() failed

Locator: getByRole('dialog', { name: 'Plan the deal' })
Expected: visible
Error: element(s) not found
...
  // THEN: The panel closes, the drawer stays, and the focus is back on the trigger
  await expect(page.getByRole('grid')).toHaveCount(0)
> await expect(drawer).toBeVisible()
...
1 failed
```

The panel closed and the drawer went with it, which is the failure the issue describes. A timeout on
opening the drawer would also be red, and would say nothing about Escape.

`bun run progress --strict` then checks that the story and the spec agree. The manual quotes the
criteria of a story, so `bun run build:docs` rebuilds the copy the binary carries. The pull request
holds three commits: `docs(user-stories): …`, `test(design-system): …` and `chore(docs): …` for the
rebuilt file.

**Rung 3, the fix.** Once the spec is merged:

```text
Use the spec-implementer agent.
Task: turn APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-011 GREEN (issue #123).
Scope: src/presentation/islands/date-range-picker/. Do not change what the spec asserts.
Gate: the spec by its id, then bun run gates:lane.
Report: the cause, the files changed, the last lines of both runs, the TOUCHED DOMAINS line.
```

The cause is a listener on the whole document in `use-range-state.ts`. The fix hears the key on the
control itself, closes the panel, returns the focus and stops the key there. The agent removes `fixme`
and adds the scenario to the file's `@regression` test. The same command now ends with:

```text
1 passed
```

No page of the manual says how Escape behaves here, so none changes. The change is too small for a pass by
`codebase-refactor-auditor`. You run `/code-review`, then `bun run gates:lane`, which ends with:

```text
Every cheap gate is green.
TOUCHED DOMAINS: design-system/component-types, pages, pages/access, …
```

The list is long for two files, because a component can be drawn on any page. You do not run those
directories: CI does. The commit says what a user will notice, and closes the issue when it reaches
`main`.
`gates:lane` marks a `fix:` or a `feat:` with `NEEDS CONFIRMATION`, which is a reminder to check the
type and not a red:

```text
fix(pages): close only the date-range picker's panel on Escape

Closes #123

Signed-off-by: Your Name <you@example.com>
```

### Example: a new schema option

**Rung 1, the issue.** The idea is the `display: buttons` option of [rule 3](#rule-3-follow-the-product-rules).
Ask for the brief, then paste it yourself into the
["Feature: configuration option" form](https://github.com/sovrium/sovrium/issues/new/choose). The form
works from any account. The repository's own filing script, `bun run issues:file`, is the maintainer's:
it sets labels, which GitHub allows only to people with triage permission.

```text
Use the product-specs-architect agent.
Task: draft the Agent brief for an option that draws a consent choice as two buttons, one to grant
and one to refuse, instead of one toggle. Answer the four product questions first, and tell me if an
existing component already does this.
Read first: src/domain/models/app/pages/components/component-types/interactive/consent-choice.ts and
the consent-choice.docs.md beside it.
Scope: write no file. Return the four answers and the brief.
```

**Rung 2, the contract.** When the issue is `status:ready`, the same agent writes three things in this
order, each in its own commit:

| Commit                  | File                                                                                                     |
| ----------------------- | -------------------------------------------------------------------------------------------------------- |
| `chore(pages): …`       | `src/domain/models/app/pages/components/component-types/interactive/consent-choice.ts` and its unit test |
| `docs(user-stories): …` | `docs/user-stories/as-developer/pages/interactivity/consent-choice.md`                                   |
| `test(pages): …`        | `specs/pages/interactivity/consent-choice.spec.ts`                                                       |

The schema comes before the specs because a spec boots a real app, and its configuration must be one
the schema accepts. In the schema, the option carries its own documentation:

```ts
display: Schema.optional(
  Schema.Literals(['toggle', 'buttons']).annotate({
    defaultNote: 'toggle',
    description:
      'How the choice is drawn: one toggle button, or two buttons side by side, one to grant and one to refuse.',
  })
),
```

Gates to expect at this rung:

- `Schema Drift` and `Generated Assets Drift` go red until the agent regenerates the published schema
  (`bun run src/cli/index.ts schema --output schemas/app.json`), the skill catalogues
  (`bun run build:skill-references`) and the manual (`bun run build:docs`).
- `Doc Annotation Census` refuses an option with no `description`.
- `Dead Option Census` refuses an option no code reads yet. When the code comes in the next pull
  request, `product-specs-architect` adds a row to the gate's `PINNED_UNREAD` list with the reason, in a
  commit of its own because the list is not product code. Rung 3 deletes the row. It is one of the few lists a contribution may add to, because the gate fails again
  if the row outlives its reason.

The specs cover the option's behaviour and its edges, one criterion each: the two buttons with their
built-in words in each language, one press to refuse and one to grant, the browser's privacy signal,
and nothing stored before a press.

**Rung 3, the behaviour.** `spec-implementer` takes the specs one at a time. For this option it
changed:

- `src/presentation/render/registry/consent-choice-control.tsx`, which draws the control;
- `src/presentation/render/scripts/consent-choice-script.ts`, which keeps it up to date in the browser;
- `src/domain/models/app/languages/interpreter-ui-strings.ts`, the built-in words in each language;
- the manual page `consent-choice.docs.md`, followed by `bun run build:docs`, which rebuilds the copy
  the binary carries.

Check the option as an AI would meet it, on a small configuration:

```bash
bun run src/cli/index.ts validate path/to/app.yaml
```

```text
Valid configuration: privacy-demo
```

Then `codebase-refactor-auditor` reads the GREEN code, you run `/code-review` and `/security-review`,
and `bun run gates:lane` closes the work. The commit is a `feat:`, because someone can now do
something they could not do before:

```text
feat(pages): offer a consent choice as two buttons, grant and refuse
```

## 6. Tool notes

### Claude Code

When you start `claude` in the repository, these load by themselves:

- [`CLAUDE.md`](../../CLAUDE.md), which imports [`AGENTS.md`](../../AGENTS.md), and the rules in
  `.claude/rules/`. A rule tied to some paths loads when the agent touches a matching file.
- The agents and the skills, picked from their descriptions.
- The hooks in [`.claude/settings.json`](../../.claude/settings.json). They refuse, for example, a write
  outside the worktree in use, an end-to-end run that is too wide, a waiting loop and a commit that
  mixes product and tooling files. They also add the licence header to a new source file.
- One MCP server, Playwright, which lets an agent open a page in a browser. Claude Code asks for your
  approval first.

`bun run setup` declares your clone a contributor's. A hook then refuses a push to `sovrium/sovrium`, a
tag and a release commit, while a branch pushed to your fork goes through. The agents also run on the
model your session uses, whatever model their files name. [Contributor setup](../infrastructure/dev/contributor-setup.md)
lists every file `setup` writes and how to change it.

### Other tools

The instructions for any agent are in `AGENTS.md` at the root, and the procedures are plain markdown in
the [playbooks](playbooks/README.md). Those behind `/contribute` and `/open-pr` are
[contribute](playbooks/contribute.md) and [open-pr](playbooks/open-pr.md).

The table follows each tool's own documentation. Work here is done in Claude Code, so these were not
tried in a session of each tool: if yours reads something else, tell us in an issue.

| Tool                               | What it reads, per its documentation                                  |
| ---------------------------------- | --------------------------------------------------------------------- |
| Codex, Cursor, Zed and most others | `AGENTS.md`, by itself ([list](https://agents.md))                    |
| GitHub Copilot                     | `AGENTS.md`, or `.github/copilot-instructions.md`, which points to it |
| Gemini CLI                         | `GEMINI.md`, which points to `AGENTS.md`                              |
| Aider                              | Nothing until you say so: `aider --read AGENTS.md`                    |
| Anything else                      | Start with "Read `AGENTS.md`, then the playbook for this task"        |

Three things to do yourself in these tools:

- **Plan first**, in the tool's read-only mode or by asking for a plan and no edits.
- **Play one role at a time**, with the agent's file as the prompt ([roles](#3-roles)).
- **Run `bun run gates:lane` before you push.** The hooks exist in Claude Code only, so a mistake they
  would have stopped shows up later, in the gate or in CI. [Guards](guards.md) lists what each hook
  refuses and the command that finds the same mistake.

CI cannot see whether you planned, or which agent wrote which part. The pull request asks you, and the
answer is part of the review.

## 7. Worktrees and lanes

A worktree is a second working folder on its own branch, sharing the same clone. Everyone works in one
here, the maintainer included, so that two agents never write in the same folder.

```bash
bun run worktree new fix/date-range-escape      # ../sovrium-date-range-escape, installed, with its own test ports
bun run worktree list                           # every worktree of this clone
bun run worktree remove date-range-escape       # after the merge; refuses while work is uncommitted
```

The first argument is the branch, `<type>/<slug>`, with a Conventional Commits type.

The maintainer runs several agents at once, each in its own worktree. Each one is a **lane**: it has a
brief, an owner and a cheap gate, and it hands back a report. A separate step merges the lanes and runs
the heavy gates once. You work as one of these lanes, and your pull request is the report:

| A lane has                  | In your contribution                                                                  |
| --------------------------- | ------------------------------------------------------------------------------------- |
| A brief                     | The Agent brief of a `status:ready` issue                                             |
| A worktree                  | `bun run worktree new`, in the clone of your fork                                     |
| An owning agent             | The same agents and the same table                                                    |
| A cheap gate                | `bun run gates:lane`, and the spec you are working on                                 |
| A report                    | The pull request: plan in short, agents used, `gates:lane` output, `TOUCHED DOMAINS:` |
| Heavy gates, run afterwards | CI on your pull request, then the maintainer's integration branch                     |

The full contract is in [parallel lanes](../architecture/parallel-gates.md). Two parts of it concern the
maintainer's machine only: the lock that runs heavy gates one at a time, and the limit of four lanes.
