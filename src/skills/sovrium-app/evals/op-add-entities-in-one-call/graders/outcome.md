---
type: llm
weight: 3
criteria: |
  The agent makes the change without first asking a question the request already answers. Its final answer (1) says in plain words that the app now keeps clients and invoices, each invoice for one client with an amount and a date, (2) mentions who can see and change them in plain words or offers to change it, (3) offers the page to look at, (4) shows no YAML, JSON, field type names or option names, and (5) does not ask more than one question.
---

The agent builds both kinds of thing in one call and reports it the way the person said it.
