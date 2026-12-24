---
# Guards what the skill must get right: the person's own words, a date.
expect:
  entity: [Invoices, invoices, Invoice, invoice]
  kind: [date]
---

{
  "status": "done",
  "summary": "Added Due date (date) to Invoices. It shows the next time the app starts.",
  "changed": [{ "kind": "field", "name": "Due date", "entity": "Invoices", "showMe": "/invoices" }],
  "live": false,
  "waitsFor": "start",
  "showMe": "/invoices"
}
