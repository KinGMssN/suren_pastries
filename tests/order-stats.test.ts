import assert from "node:assert/strict";
import test from "node:test";
import {
  emptyOrderStats,
  isDuplicateProviderEvent,
  nextRefundTotal,
  orderStatsDelta,
  orderStatsFromOrders,
  resetOrderStats,
} from "../convex/orderStats.ts";

function order(overrides: Partial<{
  status: string;
  createdAt: number;
  updatedAt: number;
  totalPaise: number;
  refundedPaise: number;
}> = {}) {
  return {
    status: "pending",
    createdAt: Date.UTC(2026, 11, 31, 18),
    updatedAt: Date.UTC(2026, 11, 31, 18),
    totalPaise: 1000,
    refundedPaise: 0,
    ...overrides,
  };
}

test("backfill and running totals include more than the former 5,000-order cap", () => {
  const orders = Array.from({ length: 6001 }, (_, index) => order({
    status: index % 3 === 0 ? "pending" : "delivered",
    totalPaise: 1000 + index,
  }));
  const aggregate = orderStatsFromOrders(orders).totals;

  assert.equal(aggregate.totalOrders, 6001);
  assert.equal(aggregate.pendingOrders, 2001);
  assert.equal(aggregate.grossRevenuePaise, orders.reduce((sum, row) => sum + row.totalPaise, 0));
});

test("cancellation keeps order history and gross value but removes pending and net revenue", () => {
  const before = order();
  const after = order({ status: "rejected", updatedAt: before.updatedAt + 1 });
  const delta = orderStatsDelta(before, after);

  assert.equal(delta.totals.totalOrders, 0);
  assert.equal(delta.totals.pendingOrders, -1);
  assert.equal(delta.totals.grossRevenuePaise, 0);
  assert.equal(delta.totals.cancelledRevenuePaise, 1000);
  assert.equal(delta.totals.netRevenuePaise, -1000);
});

test("partial and full refunds reduce net revenue exactly once", () => {
  const paid = order({ status: "preparing" });
  const partialRefund = order({ status: "preparing", refundedPaise: 400, updatedAt: paid.updatedAt + 1 });
  const firstRefund = orderStatsDelta(paid, partialRefund);
  const repeatedRefundEvent = orderStatsDelta(partialRefund, partialRefund);
  const fullRefund = order({ status: "preparing", refundedPaise: 1000, updatedAt: paid.updatedAt + 2 });
  const finalRefund = orderStatsDelta(partialRefund, fullRefund);

  assert.equal(firstRefund.totals.refundedPaise, 400);
  assert.equal(firstRefund.totals.netRevenuePaise, -400);
  assert.equal(repeatedRefundEvent.totals.refundedPaise, 0);
  assert.equal(repeatedRefundEvent.totals.netRevenuePaise, 0);
  assert.equal(finalRefund.totals.refundedPaise, 600);
  assert.equal(finalRefund.totals.netRevenuePaise, -600);
  assert.equal(nextRefundTotal(0, 400, 1000), 400);
  assert.equal(nextRefundTotal(400, 600, 1000), 1000);
  assert.equal(nextRefundTotal(1000, 1, 1000), null);
});

test("same payment delivered through another paid event does not add order or revenue totals", () => {
  const paid = order({ status: "preparing", updatedAt: 500 });
  const duplicatePaidState = order({ status: "preparing", updatedAt: 600 });
  const delta = orderStatsDelta(paid, duplicatePaidState);

  assert.equal(delta.totals.totalOrders, 0);
  assert.equal(delta.totals.pendingOrders, 0);
  assert.equal(delta.totals.grossRevenuePaise, 0);
  assert.equal(delta.totals.netRevenuePaise, 0);
  assert.equal(isDuplicateProviderEvent("evt_1", "evt_1"), true);
  assert.equal(isDuplicateProviderEvent("evt_1", "evt_2"), false);
});

test("reset state has no residual totals or day buckets", () => {
  const aggregate = resetOrderStats();
  assert.deepEqual(aggregate.totals, emptyOrderStats());
  assert.deepEqual(aggregate.days, {});
});
