# Plans and payments

| State | What the workspace can do |
| --- | --- |
| No plan yet | See everything, change nothing, and pay. An account gets one free trial, so its later workspaces start here. It can own three workspaces without a paid plan. |
| Trial, Active | Everything in its plan |
| Payment due | The same, for the grace days after a period ends |
| Read-only | See everything, change nothing, and pay |
| Suspended | Set by a super admin, with a reason. The same as read-only, and paying does not lift it. |

Owners pay under **Plan & billing**. An online payment starts the plan at once. A payment by hand starts it when a super admin approves the transaction ID.

## PayStation

| Mode | What it does |
| --- | --- |
| Sandbox | The default in development. Uses PayStation's public test account and the test cards in [their documentation](https://paystation.com.bd/documentation). No real money moves, but the plan does start, so never use it with real customers. |
| Live | Needs your own merchant ID and password. Real money. |
| Off | The default in production. Only payments by hand are offered. |

For live payments, ask PayStation to set the IPN address of your merchant account to `https://<your-domain>/api/billing/paystation/ipn`. The API never trusts what the IPN or the browser says: it asks PayStation for the status and compares the invoice and the amount. Checkouts whose customer closed the tab are checked again every few minutes. If the amount does not match, the payment waits under **Super admin → Payments → Online checkouts**.
