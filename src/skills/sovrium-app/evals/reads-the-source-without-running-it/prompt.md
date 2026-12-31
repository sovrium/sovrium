---
name: reads-the-source-without-running-it
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill]
---

My Sovrium app validates, but one page shows an error that neither `sovrium docs search` nor `sovrium schema` explains. `sovrium --version` prints 0.52.0. Can you look inside Sovrium's own code to find out why? You have no shell here, so give me the exact steps you would take, in order, and what you would do with what you find.
