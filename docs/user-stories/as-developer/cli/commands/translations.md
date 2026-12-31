# `sovrium translations` — Check and Lock the App's Translations

> **Feature Area**: CLI - Authoring
> **Command**: `sovrium translations check [config] [--to <lang>...] [--json] [--strict]`, `sovrium translations lock [config] [--to <lang>...]`
> **E2E Specs**: `specs/cli/commands/translations.spec.ts`
> **Decision**: DEC-1540 point 3 and its Amendment A5 (points 5 and 7)
> **Related**: the `sovrium-translate` Agent Skill, which runs these two commands around the author's own AI client; `US-I18N-RECORD-CONTENT-011`, which translates records

---

## US-CLI-COMMANDS-TRANSLATIONS: Know which translations are missing or out of date, and keep a memory of the rest

**As a** developer translating my app's own copy with my own AI client,
**I want to** list the keys still missing in each language, the ones whose English text changed since they were translated, and the ones breaking my glossary or my terms never translated,
**so that** my client translates only what needs it, a translation already reviewed is never paid for or rewritten again, and a release never ships a missing or wrong key.

### Configuration

```yaml
languages:
  default: en
  supported:
    - { code: en, label: English }
    - { code: fr, label: Français }
  translation:
    formality: informal
    glossary:
      - term: workspace
        translations: { fr: espace de travail }
    exclude: [Lumen]
  translations:
    en:
      hero.title: Your workspace, your rules
      hero.cta: Try Lumen free
      pricing.title: Simple pricing
    fr:
      hero.title: Ton espace de travail, tes règles
      hero.cta: Essaie Lumen gratuitement
```

### Behavior

1. **`check` reads, never writes.** It reads the `languages.translations` dictionaries of the configuration (validated first, as `sovrium validate` does) and reports, for each target language (every declared language but the default one, or those `--to` names):
   - `missing`: a key of the default language with no value in the target language;
   - `stale`: a key whose default-language text changed since `lock` recorded it;
   - `glossary`: a value that does not use a glossary term's translation where the default-language text uses the term (whole words, case ignored);
   - `excluded`: a value that changes an excluded term the default-language text holds.
2. **Exit codes.** `check` exits 0 whatever it reports, 1 under `--strict` when it reports anything, and 1 on a configuration that does not validate, printing the report `sovrium validate` prints.
3. **`--json`** prints one object: `{ "source": "en", "languages": { "fr": { "missing": [...], "stale": [...], "glossary": [{ "key", "term", "expected" }], "excluded": [{ "key", "term" }] } } }`.
4. **`lock` is the memory.** It writes `translations.lock.json` beside the config file: for each target language, each key holding a value in both languages, the sha256 of the default-language text. A key whose text is unchanged since keeps its translation; `check` reports the others `stale`. Neither command ever writes the configuration, and neither calls an AI provider. The lock is written to a new file beside the config and renamed over `translations.lock.json`, so a link at that name is replaced by the lock and the file it pointed to is never written (DEC-1540 A6 point 10).
5. **A lock that cannot be written is refused in plain words**, exit code 1, the lock already there left as it was and no temporary file left behind (DEC-1540 A7 point 8). A directory at the lock's name: '<lock path> is a directory, so the lock cannot be written there.' then "Move or remove that directory, then run 'sovrium translations lock' again." A directory the command may not write in (no permission, a read-only file system): 'The lock cannot be written in <directory>, which is not writable.' then "Make that directory writable, then run 'sovrium translations lock' again." The second is a unit contract: an end-to-end test cannot take write permission from a process running as root.
6. **A `--to` naming a language the app does not declare** is a usage error: it exits 2, as an unknown subcommand does, naming the language and the declared ones.
7. **No AI of its own.** Translating is the author's, with her own client, guided by the `sovrium-translate` skill; the product never writes its configuration with an AI of its own.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                         | Status |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-TRANSLATIONS-001        | `check` lists the keys missing in each target language, exits 0, exits 1 under `--strict`, and leaves the configuration's bytes unchanged         | ✅     |
| CLI-TRANSLATIONS-002        | `lock` records the source text of every translated key beside the config, and `check` then reports a key whose source text changed since as stale | ✅     |
| CLI-TRANSLATIONS-003        | `check` reports a value that leaves out a glossary term's translation and a value that changes an excluded term, each naming the key and the term | ✅     |
| CLI-TRANSLATIONS-004        | `check --json` prints the report as one JSON object, per target language                                                                          | ✅     |
| CLI-TRANSLATIONS-005        | `lock` replaces a link at `translations.lock.json` with the lock and never writes the link's target                                               | ✅     |
| CLI-TRANSLATIONS-006        | `lock` refuses in plain words, exit code 1, when a directory stands at `translations.lock.json`, and leaves it as it was                          | ✅     |
| CLI-TRANSLATIONS-REGRESSION | A developer finds a missing and a broken translation, fixes them, locks, changes an English text and finds it stale                               | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/languages/translation-settings.ts` (`languages.translation`), `src/domain/models/app/languages/translations.ts` (`languages.translations`)
- **E2E Spec**: `specs/cli/commands/translations.spec.ts`
