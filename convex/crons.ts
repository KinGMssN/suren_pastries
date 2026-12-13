import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval(
  "reconcile pending Razorpay payments",
  { minutes: 5 },
  internal.payments.reconcilePendingPayments,
  {},
);

crons.interval(
  "prune expired delivery auth state",
  { hours: 1 },
  internal.delivery.pruneExpiredAuthState,
  {},
);

export default crons;
