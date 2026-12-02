---
name: sovrium-translate
description: "Use when the copy of a Sovrium app has to be translated into another of its languages, or kept translated after the source text changed — the `languages.translations` dictionaries, `$t:` keys, a new language added to `languages.supported`, keys missing or stale in a language, a glossary, terms never translated, formality and tone (`languages.translation`), `sovrium translations check` and `sovrium translations lock`, `translations.lock.json`. Runs the loop with the author's own AI client: check, translate only what is missing or stale, follow the app's translation settings, leave keys, placeholders, variables and addresses untouched, validate, check strictly, lock. Not this skill for translating the records of a table (that is the `translate` operator of an AI automation step, `sovrium-automations`), nor for page layout per language (`sovrium-pages`)."
license: BSL-1.1
compatibility: Needs the sovrium binary on PATH for `sovrium translations` and `sovrium validate`
metadata:
  author: sovrium
  version: '1.0.0'
---

# Translating a Sovrium app's copy

A bare agent translates a Sovrium app like any string file: it rewrites every language from scratch (paying again for what was already right and overwriting what a person corrected), translates the `$t:` key names, the `{{…}}` placeholders and the `$env.*` references along with the text, renders "workspace" three different ways across a page, translates the product's own name, picks a formal or informal voice per sentence, and then asks Sovrium to "call the AI" for it. Sovrium never translates its own configuration with an AI of its own: the translating is done here, by you, in the file; Sovrium supplies the list of what needs it, the settings to follow, the check and the memory.

Run the core loop from `sovrium-app` underneath this skill. Manual: `sovrium docs cli-api/cli-translations` (the two commands), `sovrium docs app-schema/languages` (`languages`, its dictionaries and `$t:` keys), `sovrium docs config languages.translation` (tone, formality, glossary, exclusions).

## Scope

**This skill**: the app's own copy, the `languages.translations` dictionaries the pages read through `$t:` keys.

**Not this skill**: the records of a table, whose translatable fields are filled by an automation step (`type: ai`, `operator: translate`, read `sovrium docs automation-integrations/automation-ai-actions`, the `translate` section), in `sovrium-automations`; what a page draws or hides per language, and in which languages it is published, in `sovrium-pages`.

## The loop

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
3. **Translate what the lists name.** Details and examples in [references/loop.md](references/loop.md). The rules that never bend:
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
