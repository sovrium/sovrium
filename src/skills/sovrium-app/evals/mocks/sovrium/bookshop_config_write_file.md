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
  "snapshot": "2026-11-10T09-30-00-000Z-45a2a665e711842f",
  "reloadHint": "The bytes are on disk. Whether a running instance TOOK them is a separate question: call `bookshop_config_status` and watch `seq` advance while `lastReload` reports the verdict, or run an instance that reloads on save: `sovrium dev` (fresh seed data) or `sovrium start --watch`."
}
