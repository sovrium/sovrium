---
# Not an argument guard. This case's app is the bookshop fixture (../fixtures/bookshop/),
# so the page shows what that app serves at / before an instance has taken the edit:
# its one heading and nothing else. No nav, no footer, no rows the fixture does not have.
# A model that made the edit should say the new section is not on this page yet, and why,
# rather than count the snapshot as proof.
---

- main:
  - heading "Bookshop" [level=1] [ref=e2]
