---
name: sovrium-translate
description: 'Use when the copy of a Sovrium app has to be translated into another of its languages, or kept translated after the source text changed: the `languages.translations` dictionaries, `$t:` keys, a new language in `languages.supported`, keys missing or stale in a language, the glossary, formality and terms never translated (`languages.translation`), `sovrium translations check` and `sovrium translations lock`. Not for translating the records of a table (an AI automation step, `sovrium-automations`), nor for what a page shows per language (`sovrium-pages`).'
license: BSL-1.1
compatibility: Needs the sovrium binary on PATH for `sovrium translations` and `sovrium validate`
metadata:
  author: sovrium
  version: '2.0.0'
---

# Translating a Sovrium app's copy

You translate the app's copy yourself, in its file. Sovrium lists what needs it, gives the settings to follow, checks the result and remembers it. Sovrium never translates its own configuration with an AI of its own.

## With only the edit operations

No operation translates copy. A word the person wants used for something in the app ("we say customers") is `rename_label` (`sovrium-app`). For anything else, say plainly that you cannot translate the app here, and stop. Call only the tools you were given.

## In a terminal: the loop

1. A new language is added to `languages.supported` first. Run `sovrium validate`: it must pass.
2. Run `sovrium translations check --json` (add `--to fr` for one language). Per language it lists `missing`, `stale`, `glossary` and `excluded`.
3. Translate only the keys it lists. Any other key is current, or a person wrote it: leave it.
4. Read `languages.translation` once: `tone`, `formality`, `glossary`, `exclude`. A key listed under `glossary` or `excluded` is fixed by following that setting.
5. Write each translation in the target language's dictionary, beside the default language's entry for the same key (it may sit in a file reached by `$ref`).
6. Run `sovrium validate`, then `sovrium translations check --strict`. Fix what it names. Repeat until it exits 0.
7. Run `sovrium translations lock`. Commit `translations.lock.json` with the config.

Manual, in a terminal: `sovrium docs cli-api/cli-translations`, `sovrium docs app-schema/languages`, `sovrium docs config languages.translation`.

## Rules that never bend

- Translate the value, never the key: `hero.title` stays `hero.title`.
- Copy exactly: a `{{…}}` placeholder, a `$env.*` or `$t:` reference, an address, an email, a code, an excluded term.
- A glossary term takes its required translation wherever the source uses it.
- One formality for the whole language: the one the settings give.
- A button label stays as short as a button label.
- Never overwrite a value a person wrote, or translate a key `check` did not list.
- Never edit `translations.lock.json` by hand. Never lock before `check --strict` passes.
- Never ask Sovrium to translate, or wire a provider, connection or automation into the app for it: no such verb or setting exists. You are the translator.
- Never write configuration through an HTTP endpoint: there is none.

## Not this skill

- The records of a table: an automation step (`type: ai`, `operator: translate`), in `sovrium-automations`.
- What a page shows per language, and in which languages it is published: `sovrium-pages`.

## References

- [references/loop.md](references/loop.md): read for a worked run, what is copied exactly, how to follow each setting, what to do when `check --strict` still fails, and the loop in full.
- [references/sources.md](references/sources.md): where these practices come from.
