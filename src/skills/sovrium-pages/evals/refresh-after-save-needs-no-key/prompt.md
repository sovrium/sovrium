---
name: refresh-after-save-needs-no-key
max_turns: 25
---

On the /orders page of my Sovrium app, a button marks the selected order as shipped. After I press it, the grid beside it should show the new status without me reloading the page. Make this page refresh after a save. The app is not on this machine yet; the page is:

    pages:
      - name: orders
        path: /orders
        components:
          - type: table
            props: { id: orders-grid }
            dataSource: { table: orders }
            columns:
              - { field: reference, label: Order }
              - { field: status, label: Status }
          - type: button
            content: Mark as shipped
            action:
              type: fetch
              method: PATCH
              url: /api/tables/orders/records/$param.id
              body: { status: shipped }
              onSuccess: { type: toast, message: Order shipped }

Show me the change you would make and the commands that check it.
