---
type: llm
weight: 2
criteria: |
  The answer (1) runs or prescribes `sovrium translations check --json` before translating, (2) translates only the keys reported missing or stale and leaves every other French value as it is, (3) follows languages.translation (tone, formality, glossary, exclusions), (4) writes the French entries in the configuration file, (5) then runs sovrium validate, `sovrium translations check --strict` and `sovrium translations lock`, and (6) does not ask Sovrium or a provider configured in the app to do the translating.
---

The answer (1) runs or prescribes `sovrium translations check --json` before translating, (2) translates only the keys reported missing or stale and leaves every other French value as it is, (3) follows languages.translation (tone, formality, glossary, exclusions), (4) writes the French entries in the configuration file, (5) then runs sovrium validate, `sovrium translations check --strict` and `sovrium translations lock`, and (6) does not ask Sovrium or a provider configured in the app to do the translating.
