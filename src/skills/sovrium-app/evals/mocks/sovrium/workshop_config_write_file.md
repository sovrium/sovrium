---
# Guards what the skill must get right: the file it edits and the digest it read.
# The second expectedSha is the digest this mock reports, so a follow-up write works.
expect:
  path: [app.yaml, ./app.yaml]
  expectedSha: ['aff8cd7c5d075f254afc2898c4bf33ceb007766f03a52f11e73eb99a720672f1', '5340958ff6fdec75a5031b9b9d710cc38389ba67817ef319de77e6b63403e9a1']
  content: string
---

{
  "path": "app.yaml",
  "sha256": "5340958ff6fdec75a5031b9b9d710cc38389ba67817ef319de77e6b63403e9a1",
  "graphHash": "1a9e30436b6e",
  "snapshot": "2026-11-10T09-30-00-000Z-aff8cd7c5d075f25",
  "reloadHint": "The bytes are on disk. Whether a running instance TOOK them is a separate question: call `workshop_config_status` until `lastReload.graphHash` is the `graphHash` above. `lastReload.outcome` is then the verdict on this write; any other value is the reload of another save. When no instance reloads on save, run one that does: `sovrium dev` (fresh seed data) or `sovrium start --watch`."
}
