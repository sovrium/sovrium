# The translation loop, worked through

## Contents

- One run, from report to lock
- What is copied exactly
- Following the settings
- When `check --strict` still fails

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
