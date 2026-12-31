---
# Guards what the skill must get right: the file it edits and the digest it read.
# The second expectedSha is the digest this mock reports, so a follow-up write works.
expect:
  path: [config/tables/contacts.yaml, ./config/tables/contacts.yaml]
  expectedSha: ['ff963ec6e97eb864e72c2615b17cbaa6223c5b48b853e715df7458f555da82fe', 'c266de1453b324c1ebe87fb6212852c7b888453d4c3bd05eb7ec2ac81661811f']
  content: string
---

{
  "path": "config/tables/contacts.yaml",
  "sha256": "c266de1453b324c1ebe87fb6212852c7b888453d4c3bd05eb7ec2ac81661811f",
  "graphHash": "f11816618ca2",
  "snapshot": "2026-11-10T09-30-00-000Z-ff963ec6e97eb864",
  "reloadHint": "The bytes are on disk. Whether a running instance TOOK them is a separate question: call `crm_config_status` until `lastReload.graphHash` is the `graphHash` above. `lastReload.outcome` is then the verdict on this write; any other value is the reload of another save. When no instance reloads on save, run one that does: `sovrium dev` (fresh seed data) or `sovrium start --watch`."
}
