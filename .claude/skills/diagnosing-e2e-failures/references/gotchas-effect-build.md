# Gotchas: Effect, schema, build, CSS and the binary

Traps in Effect 4 pipelines, schema decode, formulas, the CSS corpus, generated assets, CLI verbs
and the compiled binary. Each entry gives the symptom, the cause and what to do. Search for the
words in your failure (an error string, a gate name), then check the file an entry names before
acting: the code moves on.

**Contents:** Decode errors and vanished values · Adding schema checks and annotations · Effect
types and diagnostics · Formulas and dates · Automations and services · CLI verbs and files · CSS
that paints nothing, or lands everywhere · Generated assets and the binary

## Decode errors and vanished values

- **Validation hangs on a wrong value deep in nested `children`.** With `errors: 'all'`, each level is decoded several times over. Decode with `errors: 'first'` beforehand, as `decode-app-config.ts` does, and time any new recursive union at depth 8.
- **A removed config value is refused with no hint.** A retired literal value arrives as a decoder error, not an unknown key, so the removed-keys table never sees it. Add the hint in `collectDecodeProblems` (`decode-problems.ts`).
- **An endpoint answers 500 for some inputs with no error in the log.** A domain row carries a key its `strictKeys` response does not declare. List the fields explicitly. Probe with `decodeSafe`: a plain `decodeUnknownResult` passes.
- **A decode error changes from `Expected array` to a schema's internal name.** A decoding default under a checked, named array does it. Keep the default as an annotation and apply it in application code.
- **A query answers 400, or a NULL column 500.** `Schema.optionalKey` and `withDecodingDefaultKey` refuse a key present with `undefined`. Use `Schema.optional` and `withDecodingDefault`, or the `optionalField` helper.
- **The configuration is reported valid, yet an entry has vanished.** Effect's `Schema.Record` silently drops a key its key schema refuses. Check keys on the raw object before the decode, as `prototype-key-guard.ts` does.

## Adding schema checks and annotations

- **A config refusal does not name its field.** A check on a property sees only the value. Put `Schema.makeFilter` on the field's struct, or refuse at app level (`forms-validation.ts`) when it must name the form too.
- **Adding a cross-reference check to `AppSchema` fails lint on complexity.** Group it with a neighbour in a helper of `app-declaration-validation.ts`, then run `sovrium validate` over every template.
- **`Schema Drift` reports a removed definition after adding a check.** The check came after the annotation holding the `identifier`, which inlines the schema. Put `Schema.check` before `Schema.annotate`.

## Effect types and diagnostics

- **`effectFnOpportunity` fails the diagnostics gate** on an exported function returning `Effect.gen(…)`. Write its return type, or use `Effect.fn`.
- **Test fakes of a port returning `Effect<T | undefined>` always fail the diagnostics gate.** Return an `Option`, and fake it with `Effect.succeedNone`.
- **`implicitly any` errors appear in a distant `Effect.catchTags`.** A generic error type on an optional Effect field inferred `unknown`. Default it: `<E = never>`.
- **Render code may not import a use-case.** Declare a callback on the page renderer port, build it in `src/presentation/api/pages/`, and pass it through `page-renderer-layer.ts`.

## Formulas and dates

- **A date formula works on SQLite and fails to migrate on PostgreSQL, or differs by time zone.** Use the portable functions the formula manual lists (`date_part_utc`, `days_between`, `add_days`, `YEAR`), and never compare or mix a `datetime` with a plain date.
- **A generated formula boots, then PostgreSQL refuses rows.** Division by zero, `SQRT` of a negative and `LN` of zero fail there and give NULL on SQLite. Guard with `NULLIF` or `CASE`.
- **A date is off by the zone's offset.** `DateTime.toDate` on a zoned value returns wall-clock time. Use `DateTime.toDateUtc`, or `src/domain/kernel/time/zoned-calendar.ts` for calendar boundaries.

## Automations and services

- **A chat turn says file attachments need file storage.** The AI service is built in two layers. Give any new dependency of it in both `app-services-layer.ts` and `src/infrastructure/automations/runtime-layer.ts`.
- **`toEqual` on a whole step output never passes.** `{{steps.x}}` also carries `result`, `status` and `durationMs`. Assert with `toMatchObject`, and never drop the alias: it is documented.

## CLI verbs and files

- **`SkillReferenceError: no description available` after adding a CLI verb.** Its row in `HELP_TEXT` is wider than the first column. Keep it to 32 characters, add the verb to `COMMAND_HELP`, then run `bun run build:skills`.
- **`boundaries/dependencies` refuses an import in a CLI verb.** The CLI reaches the app through `src/index.ts` and a short list of infrastructure areas (`CLI_ALLOWLIST` in `eslint/boundaries.config.ts`). Place the code to fit; do not widen the list.
- **Files seem outside the config folder on macOS.** A TypeScript config's import graph comes back with resolved paths (`/private/tmp`), YAML keeps yours. Measure from `dirname(graph.files[0])`.
- **`expect(access(path)).resolves.toBeUndefined()` never passes.** Under Bun, `access()` resolves to `null`. Assert that `access(path).then(() => true, () => false)` is `true`.
- **An archive read with `Bun.Archive` looks clean.** It silently omits symlinks and other special entries. To judge an archive, read its headers with `readTarEntries` (`src/domain/kernel/format/tar-entries.ts`).
- **A unit run of one folder runs everything.** `bun test` reads `.test.ts` as a pattern every file matches. Run `bun test <dir>`.

## CSS that paints nothing, or lands everywhere

- **A new class paints nothing, or `Generated Assets Drift` is red after a wording change.** Styles come from a committed list harvested from source, comments and strings included. Run `bun run build:css-assets` last and commit it. Write class names whole, never assembled.
- **Text turns black.** Tailwind reads `text-[var(--x)]` as a colour, so a font size written so replaces the real colour. Write the size as a literal, such as `text-[0.8125rem]`.
- **A utility class on a code block does nothing.** Its theme CSS is outside any layer, which beats Tailwind utilities. Change the generated rule instead (`code-block-styles-generator.ts`).
- **A class meant for one component lands in every app's stylesheet.** A core component type reaches its file through a shared module. Trace the importer from `attributeCorpus`, and add the file to `CORE_WALK_BOUNDARY`.
- **After a change to the button recipe, reds appear far away.** Run `bun test src/infrastructure/css` and the island budget, and search the specs for the old classes. `component-floor.ts` repeats the focus classes and must follow.

## Generated assets and the binary

- **`Generated Assets Drift` stays red after you regenerate.** The check restores the previous bytes. Commit the regenerated file, then run it again.
- **Regenerating the JSON schema leaves untracked files beside it.** `sovrium schema --output` writes companions (`app.index.json` and a folder per file). Write to a temporary folder and copy what you need. On a merge conflict, regenerate the schema, never resolve it by hand.
- **Only the compiled binary fails at import, with "requires a reflect polyfill".** Under `import()`, Bun runs ES modules before a CommonJS side-effect import. Import the polyfill through its own ES module, first, as `reflect-metadata-polyfill.ts` does.
