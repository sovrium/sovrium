---
name: keeps-placeholders-and-terms
max_turns: 8
allowed_tools: [Read, Glob, Grep, Skill]
---

`sovrium translations check --json` on our Sovrium app says German is missing `billing.seats`, whose English is "{{count}} seats in your Lumen workspace — manage them at /settings/billing". Our languages.translation glossary has workspace → de: Arbeitsbereich, formality de: formal, and exclude: [Lumen]. Give me the German value to put in the file.
