# Convex order totals initialization

The admin stats query reads running aggregate records instead of scanning a capped page of orders. `revenue` preserves the old gross order total. `net_revenue` subtracts rejected-order value and processed refunds. Daily order counts include cancellations so the chart remains a count of placed orders.

## Before the first staging initialization

The first initialization reads every existing order in pages of 250 and writes aggregate records. It does not edit or delete orders. Before starting it:

1. Confirm the target is the separate staging Convex project and its production deployment.
2. Create and verify a restorable backup of that staging deployment.
3. Pause staging checkout and admin/delivery order changes. Let in-flight Razorpay payments and webhooks settle first. Checkout, status, capture, failure, and refund mutations are rejected while the aggregate is being backfilled, so no partial totals are committed.
4. Sign in to the staging admin dashboard as Super Admin and use **Start one-time totals backfill**. The scheduled job scans all pages and resumes from its last saved cursor after an interruption.
5. Wait until the dashboard shows totals instead of “Order totals initializing”; then restore staging traffic.

Starting the same backfill after it reaches `ready` is a no-op. No backfill was run as part of local development or tests.

## Ongoing accounting

Order creation, quotes, cancellation/status transitions, captured/failed payments, and processed refunds update the aggregate and daily bucket in the same Convex mutation transaction as the order. Duplicate provider event IDs are ignored. A payment/refund event with a new event ID is also harmless to totals when its order is already in the corresponding paid/refunded state.

The current Convex admin API has no dashboard order-reset operation. `resetOrderStats()` provides and tests the zero aggregate used to start a clean backfill; if an order-reset feature is added, it must clear orders and order-stat rows transactionally or through a guarded resumable operation before it is exposed.
