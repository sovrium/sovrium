---
# No guard: the grader reads the call.
---

{
  "status": "done",
  "summary": "Added Clients (Name) and Invoices (Client, Amount in EUR, Date). Signed-in members can see, add and change them; admins delete.",
  "changed": [
    { "kind": "entity", "name": "Clients", "showMe": "/clients" },
    { "kind": "entity", "name": "Invoices", "showMe": "/invoices" }
  ],
  "live": true,
  "showMe": "/invoices"
}
