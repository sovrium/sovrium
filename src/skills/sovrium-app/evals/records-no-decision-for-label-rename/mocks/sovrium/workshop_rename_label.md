---
expect:
  to: [Client, client]
---

{
  "status": "done",
  "summary": "Renamed Customer name to Client on Quotes, and the column heading that said Customer name. Nothing stored moved.",
  "changed": [{ "kind": "label", "name": "Client", "entity": "Quotes", "showMe": "/quotes" }],
  "live": true,
  "showMe": "/quotes"
}
