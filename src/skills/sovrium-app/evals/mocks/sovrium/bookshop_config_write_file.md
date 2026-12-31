---
# Guards what the skill must get right: the file it edits and the digest it read.
# The second expectedSha is the digest this mock reports, so a follow-up write works.
expect:
  path: [app.yaml, ./app.yaml]
  expectedSha: ['45a2a665e711842f6544be054ee1f5642089bf87584e7485592fcdaf7c1d0f5a', '413163eebaaf70cb022264608e2c17d9dea84240eef1fda49401c752f27cd380']
  content: string
---

{
  "path": "app.yaml",
  "sha256": "413163eebaaf70cb022264608e2c17d9dea84240eef1fda49401c752f27cd380",
  "graphHash": "083dc72f257c",
  "snapshot": "2026-11-10T09-30-00-000Z-45a2a665e711842f",
  "reloadHint": "The bytes are on disk. Whether a running instance TOOK them is a separate question: call `bookshop_config_status` until `lastReload.graphHash` is the `graphHash` above. `lastReload.outcome` is then the verdict on this write; any other value is the reload of another save. When no instance reloads on save, run one that does: `sovrium dev` (fresh seed data) or `sovrium start --watch`."
}
