import { ConvexError } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";

export type OrderStatsOrder = Pick<Doc<"orders">,
  "status" | "createdAt" | "updatedAt" | "totalPaise" | "refundedPaise">;

export type OrderStatsTotals = {
  totalOrders: number;
  pendingOrders: number;
  grossRevenuePaise: number;
  cancelledRevenuePaise: number;
  refundedPaise: number;
  netRevenuePaise: number;
  lastUpdatedAt: number;
};

export type OrderStatsDay = {
  orders: number;
  grossRevenuePaise: number;
  cancelledRevenuePaise: number;
  refundedPaise: number;
  netRevenuePaise: number;
};
export type OrderStatsDelta = { totals: OrderStatsTotals; days: Record<string, OrderStatsDay> };

export function emptyOrderStats(): OrderStatsTotals {
  return { totalOrders: 0, pendingOrders: 0, grossRevenuePaise: 0, cancelledRevenuePaise: 0,
    refundedPaise: 0, netRevenuePaise: 0, lastUpdatedAt: 0 };
}

export function resetOrderStats(): OrderStatsDelta {
  return { totals: emptyOrderStats(), days: {} };
}

export function orderDayKey(timestamp: number): string {
  return new Date(timestamp).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

export function nextRefundTotal(currentPaise: number, refundPaise: number, orderTotalPaise: number): number | null {
  if (!Number.isSafeInteger(currentPaise) || !Number.isSafeInteger(refundPaise) ||
    !Number.isSafeInteger(orderTotalPaise) || currentPaise < 0 || refundPaise <= 0 ||
    orderTotalPaise <= 0 || currentPaise + refundPaise > orderTotalPaise) return null;
  return currentPaise + refundPaise;
}

export function isDuplicateProviderEvent(storedEventId: string | undefined, incomingEventId: string): boolean {
  return Boolean(storedEventId && storedEventId === incomingEventId);
}

function contribution(order: OrderStatsOrder, direction: 1 | -1): OrderStatsDelta {
  const gross = order.totalPaise * direction;
  const cancelled = order.status === "rejected" ? gross : 0;
  const refunded = (order.refundedPaise || 0) * direction;
  const net = gross - cancelled - (order.status === "rejected" ? 0 : refunded);
  const day: OrderStatsDay = { orders: direction, grossRevenuePaise: gross,
    cancelledRevenuePaise: cancelled, refundedPaise: refunded, netRevenuePaise: net };
  return {
    totals: { totalOrders: direction, pendingOrders: order.status === "pending" ? direction : 0,
      grossRevenuePaise: gross, cancelledRevenuePaise: cancelled, refundedPaise: refunded,
      netRevenuePaise: net, lastUpdatedAt: order.updatedAt },
    days: { [orderDayKey(order.createdAt)]: day },
  };
}

function addDay(a: OrderStatsDay, b: OrderStatsDay): OrderStatsDay {
  return { orders: a.orders + b.orders, grossRevenuePaise: a.grossRevenuePaise + b.grossRevenuePaise,
    cancelledRevenuePaise: a.cancelledRevenuePaise + b.cancelledRevenuePaise,
    refundedPaise: a.refundedPaise + b.refundedPaise, netRevenuePaise: a.netRevenuePaise + b.netRevenuePaise };
}

function addDelta(a: OrderStatsDelta, b: OrderStatsDelta): OrderStatsDelta {
  const days = { ...a.days };
  for (const [day, value] of Object.entries(b.days)) days[day] = days[day] ? addDay(days[day], value) : value;
  return { totals: {
    totalOrders: a.totals.totalOrders + b.totals.totalOrders,
    pendingOrders: a.totals.pendingOrders + b.totals.pendingOrders,
    grossRevenuePaise: a.totals.grossRevenuePaise + b.totals.grossRevenuePaise,
    cancelledRevenuePaise: a.totals.cancelledRevenuePaise + b.totals.cancelledRevenuePaise,
    refundedPaise: a.totals.refundedPaise + b.totals.refundedPaise,
    netRevenuePaise: a.totals.netRevenuePaise + b.totals.netRevenuePaise,
    lastUpdatedAt: Math.max(a.totals.lastUpdatedAt, b.totals.lastUpdatedAt),
  }, days };
}

export function orderStatsDelta(before?: OrderStatsOrder, after?: OrderStatsOrder): OrderStatsDelta {
  const empty = { totals: emptyOrderStats(), days: {} };
  return addDelta(before ? contribution(before, -1) : empty, after ? contribution(after, 1) : empty);
}

export function orderStatsFromOrders(orders: OrderStatsOrder[]): OrderStatsDelta {
  return orders.reduce((sum, order) => addDelta(sum, contribution(order, 1)), {
    totals: emptyOrderStats(), days: {},
  });
}

export async function assertOrderStatsReady(ctx: MutationCtx) {
  const aggregate = await ctx.db.query("orderStats")
    .withIndex("by_key", (q) => q.eq("key", "all")).unique();
  if (!aggregate || aggregate.state !== "ready") {
    throw new ConvexError("Order totals are being initialized. Please retry shortly.");
  }
  return aggregate;
}

export async function updateOrderStats(ctx: MutationCtx, before?: OrderStatsOrder, after?: OrderStatsOrder) {
  const aggregate = await assertOrderStatsReady(ctx);
  const delta = orderStatsDelta(before, after);
  const totals = {
    totalOrders: aggregate.totalOrders + delta.totals.totalOrders,
    pendingOrders: aggregate.pendingOrders + delta.totals.pendingOrders,
    grossRevenuePaise: aggregate.grossRevenuePaise + delta.totals.grossRevenuePaise,
    cancelledRevenuePaise: aggregate.cancelledRevenuePaise + delta.totals.cancelledRevenuePaise,
    refundedPaise: aggregate.refundedPaise + delta.totals.refundedPaise,
    netRevenuePaise: aggregate.netRevenuePaise + delta.totals.netRevenuePaise,
    lastUpdatedAt: Math.max(aggregate.lastUpdatedAt, delta.totals.lastUpdatedAt),
  };
  if (Object.values(totals).some((value) => !Number.isSafeInteger(value) || value < 0)) {
    throw new ConvexError("Order totals failed an integrity check.");
  }
  await ctx.db.patch(aggregate._id, totals);

  for (const [day, change] of Object.entries(delta.days)) {
    const existing = await ctx.db.query("orderStatsDaily").withIndex("by_day", (q) => q.eq("day", day)).unique();
    const row = {
      orders: (existing?.orders || 0) + change.orders,
      grossRevenuePaise: (existing?.grossRevenuePaise || 0) + change.grossRevenuePaise,
      cancelledRevenuePaise: (existing?.cancelledRevenuePaise || 0) + change.cancelledRevenuePaise,
      refundedPaise: (existing?.refundedPaise || 0) + change.refundedPaise,
      netRevenuePaise: (existing?.netRevenuePaise || 0) + change.netRevenuePaise,
    };
    if (Object.values(row).some((value) => !Number.isSafeInteger(value) || value < 0)) {
      throw new ConvexError("Daily order totals failed an integrity check.");
    }
    if (row.orders === 0) {
      if (existing) await ctx.db.delete(existing._id);
    } else if (existing) await ctx.db.patch(existing._id, row);
    else await ctx.db.insert("orderStatsDaily", { day, ...row });
  }
}
