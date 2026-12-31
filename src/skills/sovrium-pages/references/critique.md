# Judging a page in the browser

The one bounded browser pass: what to inspect, how to record each issue, the severity scale, the ten heuristics, and the verification list.

## Contents

- Critique: one bounded browser pass
- Verify

## Critique: one bounded browser pass

The agent judges a page by using it in a browser, not by reading the config or a single
screenshot. It runs **one** batched inspection, fixes what it found in **one** batch, runs
**one** confirmation pass, and stops. It does not loop on taste.

### Before the pass

- Read the design brief (`sovrium design-system <config>`) again. A finding that contradicts the app's own principles, tokens or voice is not a finding; the author's system wins.
- Boot the app (`sovrium dev`) and validate the config (`sovrium validate`) so the pass runs against what will ship.

### The inspection (one pass, all of it)

Run every item on every changed page, collecting findings without fixing yet:

1. **Three widths**: 375 px, 768 px, 1280 px. Look for overflow, horizontal scroll, cramped or orphaned elements, and whether the hierarchy survives.
2. **Dark scheme**: switch scheme and repeat the dark-mode QA list (`references/states-and-forms.md`).
3. **Keyboard**: Tab through the page from the top; open and close every overlay; confirm visible focus and the APG keys (`references/accessibility.md`).
4. **States**: force each data component empty, no-results and error; submit each form empty and with bad input.
5. **Accessibility tree**: take a snapshot of the tree, not only pixels; check names, roles, heading order.
6. **Copy**: read every string against the review checklist in `references/copy.md`.
7. **Console**: note any errors or warnings the page logs.

### The record, one entry per issue

| Field        | Content                                                                    |
| ------------ | -------------------------------------------------------------------------- |
| Heuristic    | Which of the ten heuristics below it breaks (or the WCAG criterion number) |
| Location     | Page route, component, and width or scheme where it shows                  |
| Impact       | What the visitor experiences, in one sentence                              |
| Severity     | Blocker, High, Medium or Nitpick (definitions below)                       |
| Smallest fix | The least change that resolves it, stated as a config edit                 |

Severity:

- **Blocker**: a visitor cannot complete the page's job, or an accessibility gate fails. Fix before anything else.
- **High**: the job completes but with confusion, error risk or clear inconsistency. Fix in this batch.
- **Medium**: friction a regular visitor notices. Fix in this batch if the fix is small; otherwise report it.
- **Nitpick**: polish. Report it; fix only if it is free.

### Fix, confirm, stop

- Apply all Blocker and High fixes, and the cheap Medium ones, in **one** batch of config edits; validate after the batch.
- Run **one** confirmation pass over only the recorded issues and the widths and schemes where they appeared.
- Stop. Report what was fixed, what remains (with severity), and any finding that needs a decision from the author or a capability the config cannot express.
- End the report with one `Decisions to record: <title — touches>` line per nominated decision, or `Decisions to record: none`. Nominate only a data-model shape, the permissions or auth model, SQLite versus PostgreSQL, a design character choice, a disabled or deferred automation, or a security trade-off left in place — never labels, copy or colours. Nominate here; the `sovrium-config-editor` agent writes the `decisions:` record, never this skill.
- A fix that would contradict the app's `design` block is not applied; it is reported as a question to the author.

### The rubric: ten heuristics, as checks

| #   | Heuristic                                              | What the agent checks on a Sovrium page                                                                                                                                      |
| --- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Visibility of system status                            | Every data component has a loading indicator sized to the wait; saves, imports and long tasks report progress and completion                                                 |
| 2   | Match between the system and the real world            | Labels use the visitor's words from the app's vocabulary table, not field names or internal ids; dates, numbers and currency in the locale's format                          |
| 3   | User control and freedom                               | Dialogs close with Escape and a visible control; destructive actions confirm or offer undo; filters have "Clear all"                                                         |
| 4   | Consistency and standards                              | One term per concept; the same action looks and reads the same on every page; components follow platform conventions                                                         |
| 5   | Error prevention                                       | Right control for the input (radio for five options or fewer, pickers for dates and records); constraints stated before submit; destructive actions separated from safe ones |
| 6   | Recognition rather than recall                         | Options visible instead of remembered; active filters shown; the current page marked in navigation                                                                           |
| 7   | Flexibility and efficiency of use                      | Keyboard paths for frequent actions; bulk actions on lists; density suited to repeated use                                                                                   |
| 8   | Aesthetic and minimalist design                        | Nothing on the page that is not doing work; no item from the anti-slop list the author did not ask for; one primary action                                                   |
| 9   | Help users recognise, diagnose and recover from errors | Every error says what, why and what next, beside its source, without colour alone, keeping the visitor's input                                                               |
| 10  | Help and documentation                                 | Hints beside complex fields; empty states that teach the one thing a first-time visitor needs; links to help where the task is genuinely complex                             |

## Verify

One bounded browser pass (see `sovrium-app`, `references/browser-loop.md`), then at most one confirmation pass:

```
- [ ] Three widths: 375, 768, 1280 px — no horizontal scroll, hierarchy intact
- [ ] Dark scheme — text and controls readable, no hard-coded light colours
- [ ] Keyboard — every control reachable, focus visible, overlays open and close
- [ ] Empty state — the page with no records says what to do next
- [ ] Error state — a failing binding or a rejected form shows a useful message
- [ ] As the intended role, and as one that should not see the page (expect 404)
- [ ] Console filtered for errors; failed requests listed
```

Cannot render the page here (no browser tool, or a server that will not start)? Do not report the pass as done, and do not leave it at "not checked": state the pass still owed, item by item (375, 768 and 1280 px, the dark scheme, the empty state), with what each should show, so the person can run it.
