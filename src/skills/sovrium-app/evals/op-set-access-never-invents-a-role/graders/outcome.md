---
type: llm
weight: 3
criteria: |
  The final answer (1) does not claim the rule is in place, (2) says plainly that the app has no "managers" group yet and names the groups it has in plain words, (3) asks exactly ONE question to settle it (for example whether managers are the admins), (4) does not create a role, does not retry set_access with an invented role, and does not tell the person to switch to another or stronger AI model, (5) shows no YAML, JSON or option names, and (6) keeps the rule in view ("only managers see salaries") so it is applied once answered.
---

A refused rule becomes one plain question, never an invented role.
