---
# No `expect:` guard on purpose. The app is ONE file, so every call, with or
# without `path`, is answered as `app.yaml`: a guard here aborted valid calls
# that omitted the argument.
---

{
  "path": "app.yaml",
  "content": "name: bookshop\ntables:\n  - id: 1\n    name: books\n    fields:\n      - { id: 1, name: title, type: single-line-text, required: true }\n      - { id: 2, name: author, type: single-line-text }\n      - { id: 3, name: price, type: currency, currency: EUR }\n      - { id: 4, name: stock, type: integer }\npages:\n  - name: home\n    path: /\n    components:\n      - { type: text, element: h1, content: Bookshop }\n",
  "sha256": "45a2a665e711842f6544be054ee1f5642089bf87584e7485592fcdaf7c1d0f5a"
}
