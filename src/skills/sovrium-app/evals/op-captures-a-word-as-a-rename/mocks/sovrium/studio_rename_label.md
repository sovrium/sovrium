---
expect:
  from: [Clients, clients, Client, client]
  to: [Customers, customers, Customer, customer]
---

{
  "status": "done",
  "summary": "Renamed Clients to Customers, on its page and in the 2 column headings that said Clients. Nothing stored moved.",
  "changed": [{ "kind": "label", "name": "Customers", "showMe": "/clients" }],
  "live": true,
  "showMe": "/clients"
}
