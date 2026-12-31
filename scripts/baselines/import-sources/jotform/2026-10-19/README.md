# Jotform (REST API v1), snapshot 2026-10-19

Pins the Jotform REST API surface `sovrium import fetch` reads for a **forms** import: the form,
its questions, its properties (where conditions live), its submissions and its uploaded files.

- **Kind**: forms.
- **Fetch surface**: `GET https://api.jotform.com/form/{id}`, `/form/{id}/questions`,
  `/form/{id}/properties`, `/form/{id}/submissions` (offset and limit, max 1000), `/form/{id}/files`.
  EU accounts use `https://eu-api.jotform.com`, HIPAA accounts `https://hipaa-api.jotform.com`.
- **Auth**: the user API key in the `APIKEY` header (or the `apiKey` query parameter).
- **Limits**: a DAILY call quota per plan (1,000 on the free plan), reset at midnight EST;
  exceeding it answers 429 until the reset.
- **Offline input**: none.

`facts.md` holds every fact with its verdict. The question, properties and submission samples are
synthetic because the docs' own examples carry no condition, no file upload, no matrix and no
pagination; those examples are on
https://api.jotform.com/docs/.
The condition JSON inside `/properties` is the least certain part (facts c4, c6, c7): replace
`samples/form-properties.synthetic.json` with a capture before writing the logic mapper.

Real captures (`samples/*.real.json`, 2026-10-20) come from a free EU sandbox account: the form,
its questions and its properties with three builder-made conditions (show a field, calculate,
skip to a page), the empty submissions and files lists, and the EU-account answer on the US host.
The fake server keeps the synthetic samples the import specs are written against.

Page contracts: None: this vendor has no page contract.
