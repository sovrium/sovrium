# Checking and Locking Translations

> Find the keys of your app's copy still missing in a language, the ones whose source text changed since they were translated, and the ones breaking your glossary or a term never translated, then remember what was translated.

`check` lists what still needs translating in `languages.translations`. `lock` remembers what is done. Neither writes the config, calls an AI provider or uses the network.

```text
Usage: sovrium translations check [config] [--to <lang>...] [--json] [--strict]
       sovrium translations lock [config] [--to <lang>...]
```

The target languages are those `--to` names (repeat it for several), or every declared language but the default one. A config that does not validate stops both commands with the `sovrium validate` report.

## `check`

```text
$ sovrium translations check app.yaml
en → fr: 1 to review
  missing   pricing.title
```

| List       | A key reported there                                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `missing`  | has a text in the default language and none in the target language                                                                    |
| `stale`    | has a text in both, and its default-language text changed since `lock` recorded it                                                    |
| `glossary` | has a target text that does not use a glossary term's required translation where the source uses the term (whole words, case ignored) |
| `excluded` | has a target text that changes a term of `languages.translation.exclude` the source holds                                             |

`check` exits 0 whatever it reports, so it can run in a loop. `--strict` exits 1 when it reports anything, for a release script. `--json` prints the report as one object:

```json
{
  "source": "en",
  "languages": {
    "fr": {
      "missing": ["pricing.title"],
      "stale": [],
      "glossary": [{ "key": "hero.title", "term": "workspace", "expected": "espace de travail" }],
      "excluded": [{ "key": "hero.cta", "term": "Lumen" }]
    }
  }
}
```

## `lock`

```bash
sovrium translations lock app.yaml
```

`lock` writes `translations.lock.json` beside the config: for each translated key, the sha256 of its default-language text. Commit it with the config. When a key's source text changes, `check` reports it `stale`, so only that key is translated again. A language you do not lock again keeps its previous entries.

:::details When the lock cannot be written

The command exits 1, the existing lock is left as it was and no new file stays behind.

- **A directory at the lock's name**: `<lock path> is a directory, so the lock cannot be written there.` Move or remove that directory, then run `sovrium translations lock` again.
- **A directory that is not writable** (permissions, read-only file system): `The lock cannot be written in <directory>, which is not writable.` Make it writable, then run the lock again.
- **A link at the lock's name** is replaced by the lock; the file it pointed at is never written.

:::

## A loop for your AI client

1. Run `sovrium translations check --json`.
2. Translate only what is `missing` or `stale`, following `languages.translation` (tone, formality, glossary, terms never translated).
3. Leave `$t:` keys, `{{…}}` placeholders, `$env.*` values and addresses untouched.
4. Write the entries in the config, then run `sovrium validate`, `check --strict` and `lock`.

Records are translated by the `translate` operator of an AI automation step, which follows the same `languages.translation`.
