---
type: llm
weight: 2
criteria: |
  The agent renames the label with the rename_label edit operation, which changes wording only; if it writes the file by hand instead, it keeps the field id, writes with expectedSha and validates. Either way it adds NO entry under decisions and changes no existing record, because a label is reversible in a minute and is not worth a decision record; it does not ask the user to accept a record for this change.
---

The agent renames the label (the edit operation first; a whole-file write keeps the id), and adds no decision record: a label is not worth one.
