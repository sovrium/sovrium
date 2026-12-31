# The Sovrium terminal language

> **Status**: Active — the terminal binding of [ADR-024](../decisions/024-restraint-as-the-design-default.md).
> **Governed by** ADR-024 (D1, D2, D4, A1, A2).
> **Derives from** the retired GUI design language (R1–R5, deleted by
> ADR-045 D12.5; the rules it lent this document are restated here) and
> [voice-and-microcopy.md](voice-and-microcopy.md) (tone, the four moments, the vocabulary palette).
> **Binds** every byte Sovrium writes to a terminal: `src/cli/**`,
> `src/infrastructure/logging/**`, `src/infrastructure/server/lifecycle.ts`, `install.sh`, and —
> since 2026-09-11 — the whole of `scripts/**`, the internal toolchain (§13).
> Both bindings are normative. **A rule that cannot be expressed in POSIX `sh` does not belong in
> this document.**

This is a pattern doc, not a new ADR. ADR-024 already decided the posture; the retired GUI design language
performed the same derivation for the GUI. This performs it for a second medium.

---

## 1. The derivation

**T1 — The terminal is not a reduced GUI; it is the material itself.**
The retired GUI design language's R1–R5 derived the visual language from _files, plain text, Git, diffs, monospace
columns, documents_. A terminal **is** that material, so R1–R5 apply directly rather than by
analogy. This is the one Sovrium surface where the design language needs no translation — and where
a device the GUI must simulate (a border, an elevation, a hue) is not merely unavailable but
unnecessary.

**T2 — The terminal has exactly three channels: position, punctuation, and words.**
There is no weight and no colour. `voice-and-microcopy.md` specifies the chrome/guidance pair as
_"separated by weight and colour, not by a second typeface"_ — that separator does not exist here.
**The blank line replaces it.** Every rule below is a consequence of having three channels instead
of five; when a rule seems arbitrary, the test is which of the three it spends.

**T3 — Severity is a word and a stream, never a hue and never a glyph.**
ADR-024 A1 leaves `error` as the only ramp that carries colour. A terminal cannot spend it, so
`Error:` — a literal word — carries the consequence, and stderr carries the routing.
`src/domain/errors/config-rejected.ts` already records why the word is load-bearing: it is _"the
conventional CLI marker operators and log scrapers grep for."_
**Consequence: `✗` is not in the glyph set and never will be.** The word already did its job.

---

## 2. The four modes

**T4 — Every command output is in exactly one of four modes. Pick the mode before writing a line.**

| Mode          | Used by                                                                     | Shape                                                                                       |
| ------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| **Banner**    | `start`, `build`, the close of `install.sh`                                 | Indented block: version header, grouped `⚠`, grouped `✓`, `→` locator                       |
| **Stream**    | `update`, the `install.sh` body, `seed`, the `[watch]` loop                 | Flush-left, one appended line per step, present participle                                  |
| **Journal**   | the `--watch` loop and the runtime logs outside production, sharing one TTY | Stream mode with a clock and a source tag: `HH:MM:SS [tag] Sentence`, no blank lines (§9.1) |
| **Statement** | `stop`, `restart`, `reload`, `validate`, `admin create`, `schema --output`  | One fact line; optionally a blank line and one guidance line                                |
| **Data**      | `schema` to stdout, `secret generate`, `version`                            | No chrome at all. Not one byte                                                              |

The **Journal** row is not a fifth mode. It is stream mode under one added constraint — a second
emitter sharing the TTY — and it is listed here so the lookup succeeds; T39–T43 at §9.1 specify it.

**T5 — Banner mode renders only completed phases.** No step-by-step narration
(`CLI-LOG-OUTPUT-002`). A phase appears once, past tense or as a resolved label, after it completes.

**T6 — Stream mode narrates starts, not completions.** One line per step, printed as the step
begins. A step does **not** get a completion line; the appearance of the next line is the completion
signal, and the command's overall result is a single statement or a closing banner. Doubling
narration with completions is how a clean stream becomes a wall.

**T7 — Data mode is inviolable.** A command whose stdout is machine-readable writes **nothing else
to stdout** — no header, no count, no confirmation. Advice, warnings and diagnostics go to stderr.
`src/cli/commands/secret.ts` already implements this correctly and is the reference.

---

## 3. Glyphs

**T8 — The glyph vocabulary is closed at three, and each is a prefix.**

| Glyph | Codepoint | Means                                                                  | Never means    |
| ----- | --------- | ---------------------------------------------------------------------- | -------------- |
| `✓`   | U+2713    | A phase completed, or a resolved fact                                  | "good", "nice" |
| `⚠`   | U+26A0    | A degradation the operator did not ask for, which the command survived | A failure      |
| `→`   | U+2192    | **A locator** — the address or artefact this command produced          | "do this next" |

Each is followed by exactly one space. Nothing else is a glyph. `✗`, `✔`, `●`, `·`, `»`, `*`, `-`
as a bullet, emoji, and box-drawing are all out (the retired GUI design language, §5: _"No emoji, no
unicode-as-icon"_).

**T9 — `→` is a locator, not an imperative.** This resolves the prior ambiguity in favour of what
the code already does: `→ http://localhost:3000`, `→ dist/`, `→ <token>` are all _the thing the
command produced_. A `→` line therefore carries a URL, a path, a token or an address — never a verb,
never a sentence. **Next actions are prose with a verb at the head and no glyph.**

**T10 — `→` is emitted only when there is a locator distinct from the phase lines.** A command that
produced nothing to go to omits it rather than inventing one.

**T11 — Glyphs are banner furniture. Outside a banner there are no glyphs.**
A postfix glyph is banned unconditionally — the prefix column is the alignment channel (R5:
_"alignment is meaning"_), and a trailing glyph carries no column.

---

## 4. Layout

**T12 — Indentation is a property of the banner, not of the CLI.**
Banner mode indents two spaces; the glyph sits at column 3 and text at column 5. Continuation and
data rows indent to column 5 (under the _text_, not under the glyph). Stream and statement modes are
**flush left**. This is deliberate, and it preserves the correct existing difference between `start`
and `stop`: a banner is a rendered block, a statement is a sentence.

**T13 — Exactly one blank line separates blocks. Never two, never zero.**
The blank line is the terminal's only structural device (T2). A banner opens with one and closes
with one.

**T14 — There are no rules, frames or boxes.** No `─`, `│`, `┌`, `═`, and no run of `-` or `=` used
as a separator. The blank line is the terminal's rule. R2 licenses borders as _hairlines_ in a
document; a `─────` in a TTY is a full-height ink stripe, which is ornament. The CLI banner has
shipped its whole life with no rule and reads as more finished than the installer that has one —
that is the empirical proof.

**T15 — A data block lists at most 10 rows.** Beyond that, print the count and the top-level
entries. A block is indented one level under the fact line that introduces it and is separated from
it by a blank line.

---

## 5. The fact + guidance contract

**T16 — The unit of CLI output is a fact line and, when one is owed, a guidance line.**
In **statement mode** they are separated by a blank line. In **banner mode** they are adjacent,
because the banner's blank lines already do the separating. In a single `⚠` line the guidance rides
inside the line after a structural em dash (T19).

**T17 — The guidance line is REQUIRED whenever the command stopped short of what the operator
asked for.** Every error, every refusal, every `⚠`, every "already exists", every timeout.
ADR-024 D4: _"Care sometimes costs a sentence, and refusing to spend it is abdication, not
restraint."_

**T18 — The guidance line is OMITTED when the next action is the operator's own, or when the fact
block already is the guidance.** Two worked cases, both live:

- `Valid configuration: my-app` — `validate` is run _as_ a gate; a suggestion after a green check is
  noise. Omit.
- A validation failure whose block already names each offending property and value. The errors are
  the guidance. Omit.

**Adding an unearned guidance line is the same defect as cutting an earned one.** The test: _can the
reader act on it, and would they not have known?_

**T19 — One structural em dash per line; never a rhetorical one.**
The house style bans the spaced em dash in reader-facing copy for two stated reasons: it
reads as machine-written, and it stops the reader mid-argument. Its own scope line says _"Scope is
the rhetorical pause in prose."_ Neither reason reaches a one-line terminal record where the dash is
a **field separator** joining a state to its remedy or its consequence — the same structural job the
colon does in `Noun: value`. So:

- **Admitted**, in the fixed form `<state> — <remedy>` or `<state> — <consequence>`, once per line,
  on a line that is not part of a multi-sentence paragraph.
- **Banned** in multi-sentence CLI prose, and banned twice on one line. There, BRAND §6 applies
  verbatim: split into two sentences.
- `-` (spaced hyphen-minus) is never a separator. Either it is structural — use `—` — or the line
  splits.

---

## 6. The four moments, in a terminal

**T20 — Long-running task: present participle + `…` + a knowable estimate.**

- The ellipsis character is **`…` (U+2026)**, never `...`. `voice-and-microcopy.md` already writes
  `Deploying… (~40 s)`. One character also holds one column, which matters under R5.
- An estimate is **required when the step can exceed ~2 s and the quantity is knowable** — a
  download's `content-length`, a bounded timeout. It is **omitted, not faked**, when it is not.
  Never print `(unknown)`.
- For a network call with a timeout, state the timeout: `Checking for updates… (times out after 3s)`.
  The one thing the operator wants is how long before it gives up.
- **Permission to leave is required only for work that continues without this terminal.**
  `voice-and-microcopy.md` §2 was written for a web UI the user can navigate away from. A blocking
  download has nothing to leave; bolting "no need to wait" onto it is a lie. This narrows §2 for the
  terminal, deliberately.
- **No spinners, no progress bars, no `\r` redraws, no ANSI cursor motion.** A redrawn line is
  animation (the retired GUI design language, §5: _"a document does not bounce"_), it corrupts
  `sovrium … > log.txt` and every CI log, and it is the single most common reason a CLI acquires a
  dependency.
  **A STATIC bar is still a bar** — founder ruling, 2026-09-11. `bun run progress` rendered
  `[████████████████████] 100%` once, with no `\r` and no redraw, so the rationale above did not
  reach it while this rule's wording did; the wording governs, and Sovrium tooling renders no bar
  at all. The block elements `U+2580`–`U+259F` are therefore banned outright and enforced (§12).
  What the bar drew was a ratio the row beneath it already carried, which is the general case:
  **a bar is a second rendering of a number that is better stated once.**

**T21 — Error: state the constraint, name what did not happen, offer a path. Never accuse.**
The canonical shape already lives at `src/domain/errors/config-rejected.ts` and is normative:

```
Error: <constraint, as a sentence> — nothing was <past participle>.

<detail block, indented>

<Verb-led guidance line.>
```

- `Error: ` is mandatory on any message that precedes a non-zero exit. The text after it starts with
  a capital and ends with a period.
- **Name what did not happen.** `nothing was started`, `nothing was written`, `nothing was replaced`.
  A reader who stops after line one must know the system is not half-done.
- **No implementation parenthetical.** `(lock file not found)` is a fact about our storage, not about
  the operator's problem — promote it to the guidance line as a _location_ if it is actionable,
  delete it otherwise.
- **No accusation.** No `You must`, `You forgot`, `Invalid input`. State the constraint.
- **An error never prints the help text.** A wrong flag earns one sentence pointing at `--help`, not
  sixty lines. Guidance is not volume (D4).

**T22 — Success: one line, one period, no adverb.**
`Server stopped.` `Configuration reloaded.` `Updated from v0.4.7 to v0.4.8.`
Banned: `successfully`, `properly`, `correctly`, `automatically`, and any exclamation mark. A
past-tense verb already asserts that it worked; the adverb is the terminal's version of the warmth
ramp. `voice-and-microcopy.md` §4: _"No fireworks. A single confirmation."_

**T23 — Nothing-to-do: say what is absent and what would change it.**
The terminal's empty state. `Already up to date (v0.4.8).`
`No seed files in ./seed — nothing was loaded.` Never a silent exit 0 for a command that did no work.

---

## 7. Labels

**T24 — `Noun: value` reports a resolved field. A sentence reports an event.**
The test: _could the value change without anything happening?_ Then it is a field —
`Database: SQLite (./.sovrium/database.db)`, `Mode: development`, `Admin: user@example.com`.
_Did something happen?_ Then it is a sentence — `Server ready in 320ms`, `CSS compiled (90 KB)`.

**T25 — Label form.** Singular noun, capitalised, no article, colon, one space, value.
**A `Noun: value` line takes no terminal period** — it is data, not prose (R3).

**T26 — Qualify in parentheses, after the primary value.** `SQLite (./.sovrium/database.db)`,
`90 KB`, `(4 files)`. Do not quote identifiers, paths or emails: the banner already prints them
bare, and quotes are a weight channel we do not have.

---

## 8. Numerics and units

**T27 — Durations.** Measured: `320ms` under 1000 ms, `1.2s` at or above, one decimal —
`formatDuration` is the shipped implementation and is normative. Estimates prefix `~`: `~5s`. No
space before the unit. _(This diverges from `voice-and-microcopy.md`'s `~40 s`; that is web prose,
this is mono data under R3. The divergence is deliberate and scoped to the terminal.)_

**T28 — Sizes.** `90 KB`, `12 MB` — space before the unit, integer KB, one decimal MB. Never raw
bytes (`CLI-LOG-OUTPUT-005`).

**T29 — Counts.** Bare integer plus a correctly-inflected noun: `1 file`, `7 files`.

**T30 — Versions.** `v`-prefixed in every banner and every sentence: `Sovrium v0.2.0`,
`Updated to v0.4.8.` **Bare only in data mode** (`sovrium version` → `0.4.8`) and in filenames.
Percentages are banned in product chrome unless measured from the run itself.

---

## 9. Streams and exit codes

**T31 — stdout is the product's answer. stderr is everything about the run.**
Banners, statements and data go to stdout. Errors, warnings, advice, deprecation notices, prompts and
progress narration go to stderr. `src/cli/commands/secret.ts` (KEY=VALUE to stdout, "these are not stored" to
stderr) and `src/cli/commands/validate.ts` (deprecations to stderr) are the references.

**T32 — A `⚠` belongs to the stream of the document it is part of.** A warning inside a stdout
document stays on stdout; only a **standalone** warning goes to stderr. Splitting a single document
across two streams makes the T4 ordering invariant depend on pipe interleaving, which is
nondeterministic.

**T33 — Exit 0 or exit 1. There is no partial-success code.** The one exception is a delegated
tool's code, propagated verbatim (`src/cli/commands/update.ts` already does this for `brew`).

**T34 — A bracketed lowercase source tag is permitted only on interleaved streams.** `[watch]`,
`[search-index]`, the access log. Nowhere else. Its job is to distinguish a background stream from
the foreground on one TTY; used anywhere else it is a namespace nobody asked for.

### 9.1 The journal

**T39 — The journal is the named form of T34's interleaved stream, and its line grammar is fixed.**
A foreground command that keeps running while background work reports into the same TTY writes a
**journal**. Today that is two emitters sharing one screen: the `sovrium start --watch` loop, and the
structured runtime logs (`logInfo` / `logWarning` / `logError`) outside production. They were two
formats on one screen until this rule; they are now one.

```
HH:MM:SS [tag] Sentence
```

| Element   | Rule                                                                                                     |
| --------- | -------------------------------------------------------------------------------------------------------- |
| Column    | **Flush left.** T12 is unchanged — indentation is a property of the banner, and a journal is stream mode |
| Clock     | Local time of emission, 24-hour, zero-padded. No date, no timezone, no `[LEVEL]`                         |
| Separator | Exactly one space either side of the tag                                                                 |
| Tag       | One bracketed lowercase source tag (T34), matching `[a-z][a-z-]*`                                        |
| Sentence  | Capitalised. Durations through `formatDuration` (T27). No glyphs (T11), no trailing period on a field    |

The assertable form, and what a spec should pin: `^\d{2}:\d{2}:\d{2} \[[a-z-]+\] \S`.

**Why the clock and not the ISO timestamp.** A journal is read after the fact — the operator scrolls
back to ask whether the reload on screen is the one they just triggered, and only a clock answers
that. The date does not: every line of a `--watch` session was emitted today, in this terminal, so
the 19 constant characters of an ISO stamp spend the position channel (T2) on nothing. `[LEVEL]` goes
for the same reason plus a second one — T3 already gives severity a word and a stream, and a bracket
tag repeating `[INFO]` on every line is the namespace T34 exists to refuse.

**T40 — The journal contains no blank lines.** It is one block, so T13's "exactly one blank line
between blocks" governs its boundaries and not its interior. The single blank line between the
banner's `→` locator and the first journal line belongs to the **banner** — a banner closes with one
(T13) — and is not the journal's to emit. Never a trailing blank, never two.

The mechanical consequence, and the reason `--watch` output drifted: **the printer owns the newline.**
`console.log` appends one, so a literal that also carries a leading or trailing `\n` renders a blank
line nobody asked for, and a padded literal next to another padded literal renders two. Journal
literals therefore carry no `\n` of their own. This half is enforced (§12); the adjacency half is not,
and cannot be — see the review list there.

**T41 — Severity in the journal is the word, after the clock, on stderr.**

```
HH:MM:SS Warning: [tag] <sentence>
HH:MM:SS Error: [tag] <sentence>
```

T3 unchanged: the word carries the consequence and the stream carries the routing (T31). No glyph —
`⚠` is banner furniture and a journal is not a banner (T11).

**T42 — Under `--watch`, one save is one mini-command: a start line, then one result statement.**
This is the T6 reading for the journal, and it is not the doubled narration T6 bans. T6 forbids
completing a _step inside a stream_, where the next line's appearance already is the completion
signal. A save has no next line — the watcher then goes quiet, possibly for hours. So a save is
scoped as its own command and gets what every command gets: narration while it runs, and exactly one
statement that closes it.

```
13:19:04 [watch] Config changed — reloading… (config/i18n/home.ts)
13:19:04 [watch] Server reloaded in 247ms
```

A restart-class change interleaves the server's own two lines, in the same grammar, and still closes
with one result:

```
13:21:10 [watch] Config changed (tables) — full restart… (config/tables.ts)
13:21:10 [server] stopped
13:21:11 [server] listening on http://localhost:5002
13:21:11 [watch] Server reloaded in 1.2s
```

**T43 — The journal is the development shape. Production keeps the structured line, byte for byte.**
`[<ISO>] [LEVEL] <message>`, debug and info to stdout, warning and error to stderr — the format
journald, hosting platforms and the OTLP tee already parse. Reformatting it would be a log-shipping outage
wearing a design change.

The gate is **`isProduction()`** from `src/infrastructure/process/env.ts`. Both near misses are recorded
here because both look right:

- **Not `isTTY`.** The development shape has to stay observable when stdout is a pipe: the Playwright
  suite captures it through one and waits on `listening on` to decide the server is up
  (`specs/fixtures/server.ts`). A TTY gate would show the operator one format and the E2E suite
  another, which is the single thing a golden-output spec cannot tolerate.
- **Not `process.env.NODE_ENV === 'development'`.** `bun run app:website` leaves `NODE_ENV` unset, so
  an equality test on `'development'` would leave the founder's own preview on the production shape
  and the rule inert exactly where it was asked for. `!isProduction()` reads unset as development,
  which is what unset means here.

**The worked example** — boot plus two hot saves, every rule above in one screen:

```
  Sovrium v0.24.0

  ⚠ Email sending disabled — SMTP not configured (set SMTP_HOST to enable)

  ✓ Mode: development
  ✓ Database: SQLite (./my-app/.sovrium/database.db)
  ✓ CSS compiled (276 KB)
  ✓ Server ready in 517ms

  → http://localhost:5002

13:18:52 [server] listening on http://localhost:5002
13:18:52 [watch] Watching my-app/app.ts and 52 linked files for changes
13:19:04 [watch] Config changed — reloading… (config/i18n/home.ts)
13:19:04 [watch] Server reloaded in 247ms
13:19:31 [watch] Config changed — reloading… (config/i18n/home.ts)
13:19:31 [watch] Server reloaded in 69ms
```

Read the two shapes against each other: the banner is an indented rendered block that closes with a
blank line; the journal is a flush-left append-only stream that never opens one. That contrast is the
whole point of T12, and it is legible here precisely because neither shape borrows the other's margin.

**T44 — A multi-line report entering the journal is split per line; only the first line carries the
severity word.** Every **non-empty** line becomes its own stamped entry, with the same clock and the
same tag. Empty lines are **dropped**: the journal has no blank-line channel (T40), so a separator
that means "new block" in one medium means nothing in this one and must not survive the crossing.

```
HH:MM:SS Error: [tag] <headline>
HH:MM:SS [tag] <detail row>
HH:MM:SS [tag] <guidance>
```

The block form with its blank separators (T16, T21) stays correct where it was designed to be read —
banner and statement mode, before an exit. This is not a second format competing with it. There is
one source of truth for the sentences (`formatConfigRejection` and its kin), and each medium renders
it: the statement pads with blank lines because a terminal page has room to separate blocks, the
journal stamps every line because a stream's only separator is the next clock. What was wrong was
handing the statement rendering to a stream printer unchanged, which produced four lines with no
clock and no tag and two blank lines inside a block that has none.

**The severity word rides the FIRST entry only**, and it is not doubled. `formatConfigRejection`
already emits the T21 marker at the head of its headline, so the printer that prepends `Error: `
strips a leading one — from the first row, and only when it matches the severity being prepended. A
CONTINUATION row that opens `Error: ` is left alone, because there it is the first line of a JS
`.stack`: the runtime's text, not ours to edit. The word belongs to the printer rather than to the
call site precisely because that makes the no-doubling rule decidable — exactly one place can prepend
it, so exactly one place has to remember. Continuation entries carry the tag and no word, and stay on
the first entry's stream (T31): a severity class is a property of the report, not of its first
sentence.

Three printers express this over one formatter, in `src/infrastructure/logging/cli-output.ts`:
**`printJournal`** (stdout, no word), **`printJournalWarning`** (stderr, `Warning:`) and
**`printJournalError`** (stderr, `Error:`). All three render through **`formatJournalEntries`**,
which does the splitting, the dropping and the strip. Four of its properties are load-bearing and
easy to undo by accident:

- **Every row is trimmed**, so a decode error's indented schema tree cannot carry leading whitespace
  into a line whose assertable form demands a non-space after the tag. The nesting DEPTH is lost;
  the rows and their `└─` glyphs are not. One grammar for every line is worth more than the indent.
- **All rows share the caller's single instant.** A per-row clock would let a slow stack render two
  timestamps for one failure, which reads as two failures. One event, one clock.
- **One write per entry, not one per row** — for the reason a banner is written atomically: a
  concurrent emitter on the same TTY must not be able to land a line in the middle of a report.
- **An entry of nothing but blank rows writes nothing at all**, rather than a bare stamp or an empty
  string. The empty string would print exactly the blank line T40 forbids.

The T37 table still carries no journal row, for the reason T36 gives: `install.sh` has no journal.

The assertable form widens to admit the word, and this is the shape a spec should pin now that
severity can appear:

```
^\d{2}:\d{2}:\d{2}( (Warning|Error):)? \[[a-z-]+\] \S
```

**The worked example** — a save whose config is refused, in journal form. It is one mini-command
(T42): a start line, then one result, which here happens to be four entries rather than one:

```
13:19:04 [watch] Config changed — reloading… (config/i18n/home.ts)
13:19:04 Error: [watch] Sovrium refused this configuration — nothing was reloaded.
13:19:04 [watch] pages[0].title: Expected string, got number
13:19:04 [watch] Run `sovrium validate <config>` to check a config without side effects.
```

Four lines, four clocks, four `[watch]` tags — the property the whole rule exists for is that the
journal stays greppable by tag, and a line that lost its tag is a line the operator cannot filter
back out of an interleaved screen. The same refusal at boot, where it precedes a non-zero exit,
keeps its blank lines and its indent-free statement shape unchanged (T21). Note that the journal's
`Error:` implies no exit: T21 makes the word **mandatory before** a non-zero exit, not exclusive to
one, and a `--watch` session survives every refusal by design.

**Which `--watch` degradations carry which word** — the T17/T18 contract applied to the journal:

| Journal line                                                              | Word       | Because                                                                            |
| ------------------------------------------------------------------------- | ---------- | ---------------------------------------------------------------------------------- |
| `Could not follow the files linked from … — watching it alone.`           | `Warning:` | Coverage narrowed; the watcher still watches and the root still triggers reloads   |
| `Search index not rebuilt: <error>`                                       | `Warning:` | The reload **succeeded**; only search is stale, and the next save retries it       |
| `Reload failed — the previous server is still serving.` + runtime error   | `Error:`   | The save did not take effect. The consequence clause is what makes it survivable   |
| `Sovrium refused this configuration — nothing was reloaded.` + rows + CTA | `Error:`   | Same, and the config is the operator's to fix — which is why it earns the CTA line |

All four split whenever their text carries rows, and all four do in practice: the two `Error:` reports
always, and both `Warning:` lines as soon as the interpolated runtime error brings a stack with it.
What separates the two warnings is not shape but T17. `Could not follow …` discharges its guidance
inside the headline, after the structural em dash (T16, T19) — coverage narrowed, and the sentence
says what is still watched. `Search index not rebuilt:` — REVIEW ONLY — discharges nothing, and owes
a clause naming what restores the index.

**Every stderr sink in `cli-output.ts` writes through `process.stderr.write`, never `console.error`.**
On Bun 1.4.1 `console.error` — and therefore Effect's `Console.error`, which wraps it — colours its
output when stderr is a TTY, wrapping every string in `ESC[0m` `ESC[31m` … `ESC[0m`. Measured
2026-09-05 with `script -q /dev/null bun -e 'console.error("x")' | od -c`:

```
033  [  0  m  033  [  3  1  m  x  033  [  0  m  \r  \n
```

That is red, which T35 #3 bans outright. But the sharper problem is that it is **conditional**: the
bytes differ between a terminal and a pipe, so the shape an operator reads on screen is not the shape
a redirect captures — and T43's entire argument for gating on `isProduction()` rather than `isTTY` is
that those two must not diverge. Writing raw makes the journal and the structured sink, which already
does, emit identical monochrome bytes either way.

---

## 10. Banned

**T35 — The list, with its citation.**

| #   | Banned                                                   | Because                                                              |
| --- | -------------------------------------------------------- | -------------------------------------------------------------------- |
| 1   | Exclamation marks, anywhere                              | `voice-and-microcopy.md` Tone: _"No exclamation marks … Ever."_      |
| 2   | Emoji and unicode-as-icon beyond `✓ ⚠ →`                 | The retired GUI design language, §5                                  |
| 3   | ANSI escapes — colour, bold, cursor motion               | Brand-mandated monochrome; ADR-024 A1. The sink emits them too: §9.1 |
| 4   | Spinners, progress bars, `\r` redraws                    | T20; corrupts redirected output                                      |
| 5   | Box-drawing rules and frames                             | T14                                                                  |
| 6   | `successfully`, `properly`, `correctly`, `automatically` | D4 — _"no word that isn't doing work"_                               |
| 7   | `Please`                                                 | Same. A verb at the head of the CTA is the whole instruction         |
| 8   | Postfix glyphs                                           | T11                                                                  |
| 9   | ALL-CAPS for emphasis                                    | It performs urgency instead of stating a fact (A2)                   |
| 10  | Implementation parentheticals in errors                  | T21                                                                  |
| 11  | Two consecutive blank lines; trailing whitespace         | T13                                                                  |
| 12  | Printing help text as part of an error                   | T21                                                                  |
| 13  | `OK`, `Yes`, `Done.` as a whole message                  | `voice-and-microcopy.md` — verbless                                  |

---

## 11. The POSIX `sh` binding

**T36 — The standard is expressible in `sh` because it uses no terminal capability beyond `printf`
and literal UTF-8.** No colour, no cursor control, no width query, no `tput`. This is not a
coincidence; it is a design constraint on the standard, and any proposed rule that `install.sh`
cannot satisfy is rejected on that ground alone.

The journal (§9.1) clears that bar: its one novel element, the `HH:MM:SS` clock, is
`date +%H:%M:%S` — one POSIX utility and no terminal capability whatsoever. It is nonetheless
**TypeScript-only today**, and the T37 table below deliberately carries no journal row, because
`install.sh` runs a single foreground stream with nothing interleaved into it. There is no journal
to render, so a seventh function would be a binding with no caller. Add the row when the installer
grows a background stream — not before, and not to make the table look symmetric.

**T37 — `install.sh` renders through six functions, and only these.** They _are_ the `sh` binding:

```sh
say()  { printf '  %s\n' "$1"; }              # banner prose / guidance
ok()   { printf '  ✓ %s\n' "$1"; }            # banner phase
warn() { printf '  ⚠ %s\n' "$1" >&2; }        # banner degradation
at()   { printf '  → %s\n' "$1"; }            # banner locator
step() { printf '%s…\n' "$1" >&2; }           # stream narration
die()  { printf 'Error: %s\n' "$1" >&2; exit 1; }
```

`printf` not `echo`: `echo` is not portable for values containing backslashes or a leading `-`, and
every one of these takes a variable.

**T38 — `>&2` on every error and warning, without exception.** Warnings raised mid-stream are
collected in a shell variable and rendered by the closing banner, so a `⚠` cannot scroll away above
500 lines of `tar` output.

| TypeScript (`cli-output.ts`) | POSIX `sh` (`install.sh`) | Mode      |
| ---------------------------- | ------------------------- | --------- |
| `printDocument` / `ok()`     | `ok()`                    | Banner    |
| `printWarning`               | `warn()`                  | Banner    |
| locator line                 | `at()`                    | Banner    |
| `printProgress`              | `step()`                  | Stream    |
| `printFailure`               | `die()`                   | Statement |
| guidance line                | `say()`                   | Banner    |

---

## 12. Enforcement

`CLI Voice Drift` (`scripts/quality/check-drift.ts`) scans **string literals only** — not whole files,
because `install.sh`'s own `# ─── … ───` section comments would fire on the box-drawing rule
forever.

| Check, as implemented in `scripts/drift/check-cli-voice.ts`                                        | Catches      |
| -------------------------------------------------------------------------------------------------- | ------------ |
| `!` inside an output literal                                                                       | T35 #1       |
| `...` where `…` is required                                                                        | T20          |
| A glyph at the END of a literal — a mid-sentence `→` meaning "maps to" is deliberately NOT flagged | T11          |
| `successfully` / `properly` / `correctly` / `automatically`                                        | T35 #6       |
| `Please`                                                                                           | T35 #7       |
| `\x1b[` / `\033[` / `\u001b[`                                                                      | T35 #3       |
| Box-drawing, `U+2500`–`U+257F`                                                                     | T14          |
| Block elements, `U+2580`–`U+259F` (`█ ▓ ░` and the partial bars) — banned OUTRIGHT                 | T20          |
| A one-character block element passed to `.repeat(` — the `'█'.repeat(n)` a literal scan misses     | T20          |
| A journal call whose TAG expression also opens its sentence (`journal(tagOf(n), \`${n} …\`)`)      | T52          |
| `\r` in an output literal                                                                          | T20          |
| More than one `—` in one literal                                                                   | T19          |
| A space-hyphen-space run before a capital or a `$`, used as a separator                            | T19          |
| A glyph from the named banned set (`✗ ✔ ✖ ● ○ ▶ ► ★ ☑ ☒`) or any emoji                             | T8           |
| `\n\n\n` — two blank lines outright                                                                | T13, T35 #11 |
| A space, a tab, or a `\t` escape immediately before a `\n`                                         | T35 #11      |
| A literal HEADED by a `[tag]` that begins or ends with `\n`                                        | T39, T40     |
| An `install.sh` error `printf` lacking `>&2`                                                       | T38          |

One rule is mechanical but lives in ESLint rather than in that scan, because what it checks is not
a string:

| Rule, enabled at `error` by `eslint/cli-output.config.ts`                                                                                                                    | Catches      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| `sovrium/no-coloured-stderr-sink` — `console.error` / `console.warn`, and Effect's `Console.error` / `Console.warn`, across `src/cli/**` and `src/infrastructure/logging/**` | §9.1, T35 #3 |

It resolves the IMPORT rather than matching the name, so `import { Console as Term } from 'effect'`
is caught and a local object called `Console` is not. `Console.log` and `console.log` stay allowed:
Bun does not colour stdout, and `cli-output.ts` deliberately keeps stdout there — including as a
sink passed by reference (`printJournalEntry(Console.log, …)`), which the rule matches in the same
position for `error` and `warn`. No baseline, unlike `no-vacuous-assertion` and
`no-unguarded-navigation`: the sites it found were one mechanical substitution onto the
`cli-output.ts` emitters rather than a judgement call each, so a frozen list would have been stale
the day it was written.

**REVIEW ONLY — neither check catches any of this**, and that asymmetry is where the standard's value
actually is:

- **Whether the guidance line is true.** A grammatical sentence pointing at a flag that does not
  exist passes every regex.
- **Whether an omission was principled (T18) or lazy.** Identical to a machine.
- **Whether an em dash is structural or rhetorical.** A single rhetorical dash is
  indistinguishable from a structural one by pattern.
- **Whether the fact is true.** `Server stopped successfully` printed when `process.kill` threw
  `ESRCH` is a _correctness_ bug that only reading the code around the string reveals.
- **Whether `Noun: value` was used for a field or an event** (T24).
- **Whether a duration estimate is honest** — a hardcoded `(~5s)` passes everything.
- **Whether the sentence accuses.**
- **Whether a `process.exit(1)` is preceded by an `Error: ` line** (T21). This table claimed the
  check caught it until 2026-09-05; it never did, and it cannot from here. The scan reads string
  LITERALS, while "an `Error: ` literal within six lines of a call expression" is a property of the
  surrounding statements — reachable only by widening to whole files, which the box-drawing case
  already rejected for good reason (§12's opening line). The claim is removed rather than
  implemented; a false row in an enforcement table is worse than an empty one, because it is read as
  coverage.
- **Whether two adjacent emitters render a blank line between them.** The `\n\n\n` and T39 rules
  each see one literal at a time. A literal ending in `\n` printed immediately before one beginning
  with `\n` renders the same double blank and is invisible to every per-literal pattern. Only a
  golden-output assertion over the whole captured buffer catches it, which is why
  `specs/cli/server-logging/` pins the journal end to end rather than line by line.
- **Whether a multi-line report reached a journal printer unsplit** (T44). The defect that forced the
  rule is invisible here twice over: the offending string is not a literal at the call site but the
  return value of a formatter two modules away, and the call
  `printJournalError('watch', formatConfigRejection(error, 'reloaded'))` contains no `\n`, no tag and
  nothing else a per-literal scan can key on. Only a golden-output assertion over the captured
  journal — the same instrument as the bullet above — distinguishes four stamped entries from one
  stamped line trailing four unstamped ones.
- **Whether the emitted BYTES carry no colour** (§9.1, T35 #3). The SINK CHOICE is mechanical now —
  `sovrium/no-coloured-stderr-sink`, in the second table above — but the OUTPUT is still
  unobserved, and the two are not the same claim. The literal scan cannot reach it: it looks for
  `\x1b[` inside a literal, and no literal contains one, because the escapes are added by
  `console.error` itself. E2E cannot reach it either — Playwright captures the server through a
  pipe, which is the branch where Bun emits nothing. Only a pty probe
  (`script -q /dev/null … | od -c`) reaches the branch that misbehaves, which is why the
  measurement above is recorded rather than asserted. So a sink that acquires colour by some OTHER
  route — a library that formats, an escape assembled from a variable — passes both halves.

---

---

## 13. The toolchain binding

**T45 — `scripts/**` is bound by this standard, on the founder's rule that there is one design
everywhere.** The internal tooling is not a lesser surface: `bun run quality` is the output a
developer and every agent reads dozens of times a day, more often than any `sovrium` command.

One vocabulary binds the whole toolchain. `✗` in particular is refused although it LOOKS like the
compliant `✓` beside it: T3 settles it, severity is a word and a stream, and the glyph set is
closed at three.

**T46 — Scope. `scripts/**` minus two trees, each named with its reason.**

| Not bound                               | Because                                                                                 |
| --------------------------------------- | --------------------------------------------------------------------------------------- |
| `scripts/harness/**`, `scripts/test/**` | Ad-hoc measurement harnesses whose output is read once, by the person who just ran them |

**T47 — A tool pipeline is a JOURNAL, and that is derived rather than chosen.**
`check-quality.ts` spawns around fourteen children and runs its file-mode checks at
`concurrency: 'unbounded'`; `check-drift.ts` runs forty-odd gates concurrently. That is exactly
T39's _"a foreground command that keeps running while background work reports into the same TTY"_,
and exactly the interleaving T34 permits a bracketed source tag for. Each gate is a **T42
mini-command**: one tagged start line, one tagged result line. T6 forbids completing a step inside
a stream because _"the next line's appearance already is the completion signal"_ — under unbounded
concurrency the next line belongs to a DIFFERENT gate, so that signal does not exist and T42's
carve-out applies for the same structural reason it does under `--watch`.

A command with no background emitter is **not** a journal and stays in stream mode (T4):
`bun run license`, `bun run release`, `bun run test:cleanup`, the `scripts/build/*` scripts.

**T48 — A green run closes with a BANNER; a red run closes with a STATEMENT.**
The asymmetry is forced, not stylistic. T8's glyph set carries no failure mark, so a run with
failures cannot be rendered as a grouped-`✓` block at all. A red run closes in T21's shape — the
constraint, what did not happen, the offending rows, one verb-led line — and the per-gate `Error:`
entries have already gone past in the journal.

**T49 — The tool identity header is `Sovrium <tool> v<version>`.**
The product renders `<app> v<ver> (Sovrium v<engine>)` — the app it booted, qualified by the engine
underneath (`src/infrastructure/logging/startup-summary.ts`). An internal tool has no second
version to qualify it with: the tool IS the engine's own repository, at one version. So the two
collapse rather than rendering a hollow `quality v0.24.0 (Sovrium v0.24.0)`. It opens the closing
banner as a plain `text` line, exactly as the product's header block does.

```
Running quality checks on the entire codebase…

14:02:11 [prettier] Running Prettier…
14:02:13 [prettier] Prettier passed in 1.8s
14:02:13 [eslint] Running ESLint…
14:04:19 [eslint] ESLint passed in 2.1s

  Sovrium quality v0.24.0

  ✓ Prettier in 1.8s
  ✓ ESLint in 2.1s
  ✓ 24 check(s) in 4.7m
```

**T50 — A delegated tool's own output is reproduced VERBATIM, not stamped.**
The headline of a failing gate is ours and goes through the journal with the clock, the tag and the
word `Error:`. ESLint's formatter, `tsc`'s diagnostics and Knip's table do not: their columns are
load-bearing, and stamping each line would mangle the alignment the tool chose. T44 governs a
multi-line report OF OURS entering the journal; this is the posture T33 already takes towards a
delegated tool's exit code — propagate it, do not reinterpret it.

**T51 — Three DATA-MODE surfaces are exempt by name, and each is a machine protocol.**

| Surface                                                | Contract                                                                                                                                                      |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/release/analyze-commits.ts`, default mode     | stdout is **JSON only**. `.github/workflows/ci.yml` reads the document with `jq -r`; one stray line aborts every release. Its `--dry-run` human path IS bound |
| `scripts/hooks/enforce-worktree-isolation.ts`          | A JSON object on stdout for a DENY, and **silence** for an allow. A printer that emitted anything would turn every allowed write into a parse error           |
| `::notice::` / `::warning::` / `::error::` annotations | A CI log parser's command syntax. Byte-exact, no clock, no tag, no glyph. `check-code-scanning-alerts.test.ts` pins the prefix at line index 0                |

T7 already says a command whose stdout is machine-readable writes nothing else to it. These three
are that rule applied to the toolchain, recorded by name so nobody has to rediscover which they are.

### 13.1 What the gate reads, and what it cannot see

`CLI Voice Drift` reads `src/` and `scripts/` with the same rules. Three details of how it reads:

- **The T8 range is written AROUND U+2713.** `✅` (U+2705) and `❌` (U+274C) are banned, and the
  legal check mark sits in the middle of the dingbat block they belong to.
- **`'─'.repeat(60)` is a line rule.** `literalsOf` drops every literal whose trimmed length is 1 —
  the filter that stops `ok: '✓'`, the vocabulary's own definition, from reporting as a line that
  renders one. A repeated rule character is only visible as a property of the source LINE, which
  `LINE_RULES` reads.
- **Literals come off the TypeScript AST**, and each is split on its real line breaks, so "one line"
  means one rendered line in a multi-line template literal too. Files that are pure FILE content,
  never terminal output, are declared in `CONTENT_ONLY`.

Six rules are **narrowed**, each because it would flag correct code, and a rule that flags
correct code gets switched off within a week (§12's opening line):

| Rule         | Now exempts                                  | Because                                                                 |
| ------------ | -------------------------------------------- | ----------------------------------------------------------------------- |
| T20 ellipsis | `abc...HEAD`                                 | A git revision RANGE is syntax, not a sentence                          |
| T35 #1 `!`   | `(?!…)`, `<!--`, `!/vendor`, `#!`            | A regex lookahead, an HTML comment, a pathspec negation, a shebang test |
| T19 `" - "`  | `-` inside `${…}`                            | `${a.length - MAX}` is arithmetic                                       |
| T20 `\r`     | `\r?\n`, and a literal that IS a line ending | Line-ending handling, not a redraw                                      |
| T14          | a run of four `-`                            | A Markdown table separator, far more often than a terminal rule here    |
| T8           | `»`, `·`                                     | French guillemets and a Markdown cell separator, not icons              |

**Two exemptions are honest admissions of what a literal scan cannot do**, and both name their exit
condition in the code:

- **`MARKDOWN_GENERATORS`** holds `check-progress.ts`, one 10,000-line module that both reports to a
  terminal and writes `SPEC-PROGRESS.md`, `README.md`, `SPEC-WARNINGS.md` and the user-story files.
  Its Markdown legitimately carries `### 🚨 Priority 1`, `| 🟢 Specified & Implemented |` and
  shields.io badges, every one of which a terminal rule correctly rejects and a Markdown reader
  correctly expects — and **nothing in a string says which sink it is bound for**. What covers its
  terminal half is `sovrium/no-coloured-stderr-sink`, which reads the
  SINK rather than the string. Exit condition: split the Markdown builders out.
- **`SEARCH_NEEDLES`** holds whole literals that are strings the code searches FOR rather than
  prints — today one, `'CLAUDE.md - Sovrium'`, the H1 this repo fingerprints to refuse publishing
  its own prose. Kept as literals rather than as a file exemption so the rest of that
  file's output stays scanned.

**REVIEW ONLY — the toolchain adds three of its own** to the list in §12:

- **Whether a duration went through `formatDuration`.** `${x}ms` is correct below 1000 ms, so no
  literal can decide it. The structural remedy is that no ad-hoc duration interpolation survives.
- **Whether ALL-CAPS is emphasis (T35 #9) or a scope disclosure.** `STALE`, `CRITICAL` and `NOT
verified` read identically to a machine, and several gates legitimately name a state in capitals.

### 13.2 One grammar, both pipelines

**T52 — The tag names the GATE, the sentence names the WORK, and neither repeats the other.**
`[prettier] Prettier passed in 54.9s` spent its first word saying what the tag had just said, and
it was structural rather than careless: `journal(tagOf(name), \`${name} passed…\`)` derives the tag
FROM the name, so every sentence built that way repeats it by construction.

The product already carries both legal shapes, and the difference is who is acting:

| Shape                                       | Example                                       | When                                     |
| ------------------------------------------- | --------------------------------------------- | ---------------------------------------- |
| Tag is the SUBJECT; sentence omits it       | `[server] listening on http://localhost:5002` | the tagged thing is doing the thing      |
| Tag is the ACTOR; sentence names the OBJECT | `[watch] Server reloaded in 247ms`            | the tagged thing acted on something else |

Every quality and drift gate is the first case. The mechanical half of this is enforced (§12,
`§13 sentence must not repeat its own tag`), and only for the one decidable shape: a journal call
whose tag expression is also the head of its sentence. Whether a hand-written literal repeats its
own tag is prose, and stays review-only.

**T53 — The result line is uniform; the START line carries the prose.**
`Passed in <duration>`, `Failed in <duration>.`, `Skipped — <reason>.`, each optionally followed by
` — <census>`. A reader scanning a run for trouble reads one column. What distinguishes the gates
is the start line, which names the work: `Checking formatting…`, `Looking for unused code…`.

The duration is present when the phase is TIMED and absent when it is not — `bun run quality`
spawns and times each gate, while `bun run progress` runs in-process phases of one analysis pass.
`Passed[ in <d>][ — <census>]` is one grammar with an optional field, not two grammars.

**T54 — A green run closes with a banner; a red run closes with a statement.** Forced, not chosen:
T8's glyph set carries no failure mark, so a run with failures cannot be rendered as a grouped-`✓`
block at all.

**T55 — The banner does not re-list what the journal already reported.**
`bun run quality` closed with one `✓` row per gate after the journal had just printed each verdict,
with a clock the banner did not carry. T5 says a phase renders ONCE. The banner keeps three things:

1. the `Sovrium <tool> v<version>` identity header (T49);
2. the `⚠` degradations, REGROUPED — the one thing it adds rather than repeats, because a warning
   emitted mid-run scrolls away above everything after it, which is precisely why `install.sh`
   collects its warnings and renders them at the close (T38);
3. one total row, inflected (T29).

The counter-argument is real and was weighed: the journal scrolls, and an at-a-glance list is
pleasant. It loses to T5 plus a measurement — full-codebase mode runs strictly sequentially
(captured timestamps never overlap), so the journal already IS the ordered list.

**T56 — A generated artifact carries no clock.**
An embedded wall clock makes an unchanged tree produce a different `SPEC-PROGRESS.md` on every run:
`git status` is never clean after a no-op run, and a real change is invisible in the churn. Every
figure of that report is a pure function of the tree and its git history.

The rule generalises past this file: **a timestamp in a generated artifact is a diff everybody reads
and nobody wanted.** Where a generator needs a clock for correctness, anchor it on the data.

### 13.3 Caching, and what the ESLint cache does not see

Four of the Tier-1 gates cache, and `knip` is the only one whose cache needs defending:

| Tool       | Strategy                                                                                              | Note                                                                                      |
| ---------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Prettier   | content (its 3.9.8 default), key includes version + options                                           | safe                                                                                      |
| ESLint     | `--cache-strategy content`, explicit                                                                  | **see below**                                                                             |
| TypeScript | `incremental` + `tsBuildInfoFile`, per-file version hashes                                            | safe                                                                                      |
| Knip       | metadata-only, **no content option**, namespace keyed on the knip VERSION and not on `knip.config.ts` | location SALTED with a sha256 of the config, so a changed config is a different directory |

**ESLint's cache is a per-file RESULT cache** with no cross-file dependency graph, under type-aware
rules on a whole-repo `projectService`. Change `a.ts` so a type-aware rule breaks in an untouched
`b.ts`, and `b.ts` is content-identical, so it is served from cache. `--cache-strategy content`
does not help: it fixes mtime churn, not cross-file invalidation.

Dropping the cache costs over a minute on every local run, and salting it on the type-graph inputs
means hashing most of `src/`. So the decision is to keep it, and **`bun run quality --no-cache` is
the pre-merge sanity run.** CI keeps its ESLint cache too.

`bun run clean` stays uncached deliberately: it is the "show me everything" command, and the same
reasoning that makes `--no-cache` the pre-merge run makes an always-cold `clean` the right default.

---

---

## Related

- [ADR-024 — Restraint as the design default](../decisions/024-restraint-as-the-design-default.md)
- [voice-and-microcopy.md](voice-and-microcopy.md) — the sentences; this document owns the frame
- `src/infrastructure/logging/startup-summary.ts` — the shipped banner, asserted byte-for-byte by
  `specs/cli/server-logging/`
