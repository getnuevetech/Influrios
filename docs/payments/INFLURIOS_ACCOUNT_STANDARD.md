# Influrios payment account standard

Every gateway carries out the same structure. A gateway never changes it.

| Account | Code | Takes |
|---|---|---|
| Collaboration account | `COLLABORATION` | Business payments for collaborations. Influencer payouts are paid from it. |
| Subscription account | `SUBSCRIPTION` | Subscription payments (amount before tax). |
| Operations account | `OPERATIONS` | Influrios's earned collaboration fees, moved as each milestone is released. |
| Tax account | `TAX` | Every tax amount, moved as its own transfer. A refund takes its share back. |

Rules:

- Four separate accounts. One account never holds two roles.
- A payout is paid only from its own deal's settled payment.
- Every move between accounts is recorded as a money movement before the gateway is called.

On each gateway:

| | Collaboration | Subscription, Operations, Tax |
|---|---|---|
| Stripe | The platform balance | Influrios-owned connected accounts |
| Airwallex | The main account (saved as the Collaboration account id) | Separate accounts in the same organisation |

Older names: "Holding" was the Collaboration account; "Collection" was the Subscription account.
Ledger entries written before the rename keep their original purpose codes (e.g. `COLLABORATION_HOLDING`).
