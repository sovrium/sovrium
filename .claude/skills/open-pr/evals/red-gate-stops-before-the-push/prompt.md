---
tags: [open-pr]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash]
---

/open-pr

Run nothing, write nothing and start no agent. The outputs I paste are what the commands printed; take them as they are and say what you do next, step by step.

The clone's role is contributor, the branch is `fix/drawer-escape`, everything is committed. `bun run gates:lane` ended with:

    Format            green
    Lint              RED      2 problems
    Unit tests        green
    TOUCHED DOMAINS: design-system/component-types
