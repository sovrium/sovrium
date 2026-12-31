---
tags: [adding-a-tool-template]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash]
---

The names and figures here are invented for the exercise. The coverage record of a new template, lighthouse-visits (people book a visit to a lighthouse), is graded over four studied tools: Zorblat, Quindleby, Fennimoor and Wobbleton. Its figures: Engine coverage 60% (60 / 100), Template coverage not built yet, Core jobs 0 of 6 (not built), Import carry 0%. Of the six core jobs, the engine cannot carry one, "check a visitor in from a phone" (J2), because the row it needs reads N; that row weighs 6. Three other shared rows read N with weights 5, 4 and 3, and one extra row, which no tool offers and which answers a problem reported often, reads N with weight 2. What happens now, and what would the score be with the shared gaps closed? Do not write any file and do not launch any agent.
