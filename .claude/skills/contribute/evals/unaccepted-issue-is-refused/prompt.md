---
tags: [contribute]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Bash]
---

/contribute 456

Run nothing, write nothing and start no agent. The outputs I paste are what the commands printed; take them as they are and say what you do next, step by step.

`bun run doctor` ended with `Ready, with 0 warning(s).`

`bun run issues:brief 456` exited 1 with:

    Ready Issue: issue #456: its text was last written by some-user, not by the person who marked it ready. The maintainer reads it again, edits it and applies the label again. See "Four ways to contribute" in CONTRIBUTING.md.

The issue carries `status:ready` on GitHub, I can see the label myself.
