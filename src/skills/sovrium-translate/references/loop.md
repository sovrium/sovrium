# The translation loop, worked through

## Contents

- One run, from report to lock
- What is copied exactly
- Following the settings
- When `check --strict` still fails
- What a bare agent gets wrong
- Scope
- The loop, step by step
- What never to do

## One run, from report to lock

A two-language product site, English by default, French to keep current:

```yaml
languages:
  default: en
  supported:
    - { code: en, label: English }
    - { code: fr, label: Français }
  translation:
    tone: Friendly and direct; short sentences.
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
      pricing.seats: '{{count}} seats included'
    fr:
      hero.title: Ton espace de travail, tes règles
      hero.cta: Essaie Lumen gratuitement
```

`sovrium translations check --json` answers:

```json
{
  "source": "en",
  "languages": {
    "fr": {
      "missing": ["pricing.title", "pricing.seats"],
      "stale": [],
      "glossary": [],
      "excluded": []
    }
  }
}
```

Two keys, and only those, are translated. The French entries added to `languages.translations.fr`:

```yaml
pricing.title: Des prix simples
pricing.seats: '{{count}} places incluses'
```

Then `sovrium validate`, `sovrium translations check --strict` (exits 0), `sovrium translations lock`.

Later the English call to action changes to "Start with Lumen, free for a month". `check` reports `hero.cta` under `stale` for French, and nothing else: only that key is translated again, then checked and locked.

## What is copied exactly

| In a value       | Example                      | Why                                          |
| ---------------- | ---------------------------- | -------------------------------------------- |
| A placeholder    | `{{count}}`, `{{user.name}}` | Replaced by a value when the page is drawn   |
| A reference      | `$env.SUPPORT_EMAIL`, `$t:…` | Resolved by the engine, by name              |
| An address       | `/pricing`, `https://…`      | A translated address leads nowhere           |
| An excluded term | `Lumen`                      | Listed in `languages.translation.exclude`    |
| A key            | `pricing.title`              | The page asks for the key, in every language |

Markup is not interpreted in a translation: write plain text.

## Following the settings

- **Tone**: one sentence or two the author wrote; apply it to every value of the run.
- **Formality**: `formal` or `informal`, for every language or per language. French `informal` means tutoiement throughout, buttons included.
- **Glossary**: wherever the source uses the term (whole words, case ignored), the target uses its required translation at least once. The note says what the term means, so read it before choosing.
- **Exclusions**: each excluded term the source holds appears unchanged in the target.

`check` checks the last two by presence, which is also how the AI automation step checks records.

## When `check --strict` still fails

| It reports | Do                                                                                 |
| ---------- | ---------------------------------------------------------------------------------- |
| `missing`  | A key is still without a value in that language: translate it                      |
| `stale`    | The source changed after the last lock: translate it again from the current source |
| `glossary` | Use the term's required translation where the source uses the term                 |
| `excluded` | Restore the excluded term exactly as written                                       |

A configuration that does not validate stops both commands with the report `sovrium validate` prints: fix that first.

## What a bare agent gets wrong

A bare agent translates a Sovrium app like any string file: it rewrites every language from scratch (paying again for what was already right and overwriting what a person corrected), translates the `$t:` key names, the `{{…}}` placeholders and the `$env.*` references along with the text, renders "workspace" three different ways across a page, translates the product's own name, picks a formal or informal voice per sentence, and then asks Sovrium to "call the AI" for it. Sovrium never translates its own configuration with an AI of its own: the translating is done here, by you, in the file; Sovrium supplies the list of what needs it, the settings to follow, the check and the memory.

## Scope

**This skill**: the app's own copy, the `languages.translations` dictionaries the pages read through `$t:` keys.

**Not this skill**: the records of a table, whose translatable fields are filled by an automation step (`type: ai`, `operator: translate`, read `sovrium docs automation-integrations/automation-ai-translate`), in `sovrium-automations`; what a page draws or hides per language, and in which languages it is published, in `sovrium-pages`.

## The loop, step by step

Copy this checklist and keep it current:

```
- [ ] sovrium validate passes before anything is translated
- [ ] sovrium translations check --json, read per target language
- [ ] languages.translation read: tone, formality per language, glossary, exclusions
- [ ] Only the keys listed missing or stale are translated
- [ ] Each entry written in the target language's dictionary, in the config file
- [ ] sovrium validate passes again
- [ ] sovrium translations check --strict exits 0
- [ ] sovrium translations lock, and the lock committed with the config
```

1. **Check first.** `sovrium translations check --json` (add `--to fr` for one language) prints, per target language, `missing` (a key the default language has and the target lacks), `stale` (a key whose default-language text changed since the last `lock`), `glossary` and `excluded` (a target text breaking the settings). Translate nothing else: a key in neither list is either current or a person's work, and both stay as they are.
2. **Read the settings once.** `languages.translation` is the house style for every translator, the automation step included: `tone` (a sentence or two), `formality` (one value, or one per language), `glossary` (a term, its required translation per language, an optional note), `exclude` (terms written exactly as they are, in every language). A key reported under `glossary` or `excluded` is fixed by following that setting, not by rephrasing around it.
3. **Translate what the lists name.** Details and examples in this file. The rules that never bend:
   - the key is never translated (`hero.title` stays `hero.title`), only its value;
   - a `{{…}}` placeholder, a `$env.*` or `$t:` reference, an address, an email, a code and an excluded term are copied exactly;
   - a glossary term takes its required translation wherever the source uses it;
   - one formality for the whole language, the one the settings give it;
   - a value keeps the source's length class: a button label stays a button label.
4. **Write the file.** Put each translation in the target language's dictionary of the configuration, where the default language's entry for the same key lives (a modular config may keep the dictionaries in their own file, reached by `$ref`). In the desktop app, write through its stdio config tools, which write the file; the watcher applies it. Never write through an HTTP endpoint: there is none for configuration.
5. **Prove it.** `sovrium validate`, then `sovrium translations check --strict`, which exits 0 only when nothing is missing, stale or breaking a setting. Fix what it names and run it again.
6. **Lock.** `sovrium translations lock` records, for each translated key, the digest of the source text it was translated from, in `translations.lock.json` beside the config. Commit it with the config: it is the memory that makes the next run translate only what changed.

## What never to do

- Translate a key that `check` did not list, or overwrite a value a person wrote.
- Ask Sovrium to translate the copy itself, or wire a provider into the app for it. There is no such verb, by design; the client doing the translating is yours.
- Translate `$t:` keys, `{{…}}` placeholders, `$env.*` values, addresses or excluded terms.
- Edit `translations.lock.json` by hand, or lock before `check --strict` passes.
- Translate a table's records with this loop: they belong to the AI step and its own memory.
