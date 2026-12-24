---
expect:
  when: [schedule]
  do: [email]
---

{
  "status": "done",
  "summary": "Added the automation Remind late payers: every weekday at 9:00, it emails the Client email of each Invoice whose Status is Sent and whose Due date is past. Test it with: sovrium automations test remind-late-payers.",
  "changed": [{ "kind": "automation", "name": "Remind late payers" }],
  "live": true
}
