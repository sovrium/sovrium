---
# Not an argument guard: no arguments; the call validates the files on disk.
---

{
  "valid": false,
  "findings": [
    {
      "path": "tables[0].fields[1]",
      "message": "Unknown property 'lable' on field type 'single-line-text'",
      "accepted": [
        "id",
        "name",
        "label",
        "description",
        "required",
        "unique",
        "type",
        "default"
      ],
      "severity": "error"
    }
  ],
  "notices": []
}
