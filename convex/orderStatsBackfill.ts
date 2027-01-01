import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { orderStatsFromOrders } from "./orderStats";

export const page = internalQuery({
  args: { paginationOpts: paginationOptsValidator },
  handler: (ctx, args) => ctx.db.query("orders").order("asc").paginate(args.paginationOpts),
});

export const applyPage = internalMutation({
  args: {
    expectedCursor: v.optional(v.string()),
    nextCursor: v.optional(v.string()),
    isDone: v.boolean(),
    orders: v.array(v.any()),
  },
  handler: async (ctx, args) => {
    const stats = await ctx.db.query("orderStats")
      .withIndex("by_key", (q) => q.eq("key", "all")).unique();
    if (!stats || stats.state !== "backfilling" || (stats.backfillCursor || undefined) !== args.expectedCursor) {
      return false;
    }

    const batch = orderStatsFromOrders(args.orders);
    for (const [day, change] of Object.entries(batch.days)) {
      const existing = await ctx.db.query("orderStatsDaily")
        .withIndex("by_day", (q) => q.eq("day", day)).unique();
      const values = {
        orders: (existing?.orders || 0) + change.orders,
        grossRevenuePaise: (existing?.grossRevenuePaise || 0) + change.grossRevenuePaise,
        cancelledRevenuePaise: (existing?.cancelledRevenuePaise || 0) + change.cancelledRevenuePaise,
        refundedPaise: (existing?.refundedPaise || 0) + change.refundedPaise,
        netRevenuePaise: (existing?.netRevenuePaise || 0) + change.netRevenuePaise,
      };
      if (existing) await ctx.db.patch(existing._id, values);
      else await ctx.db.insert("orderStatsDaily", { day, ...values });
    }

    const next = args.isDone ? undefined : args.nextCursor;
    await ctx.db.patch(stats._id, {
      totalOrders: stats.totalOrders + batch.totals.totalOrders,
      pendingOrders: stats.pendingOrders + batch.totals.pendingOrders,
      grossRevenuePaise: stats.grossRevenuePaise + batch.totals.grossRevenuePaise,
      cancelledRevenuePaise: stats.cancelledRevenuePaise + batch.totals.cancelledRevenuePaise,
      refundedPaise: stats.refundedPaise + batch.totals.refundedPaise,
      netRevenuePaise: stats.netRevenuePaise + batch.totals.netRevenuePaise,
      lastUpdatedAt: Math.max(stats.lastUpdatedAt, batch.totals.lastUpdatedAt),
      state: args.isDone ? "ready" : "backfilling",
      backfillCursor: next,
    });
    if (!args.isDone && next) {
      await ctx.scheduler.runAfter(0, internal.orderStatsBackfill.run, { cursor: next });
    }
    return true;
  },
});

export const run = internalAction({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const result = await ctx.runQuery(internal.orderStatsBackfill.page, {
      paginationOpts: { numItems: 250, cursor: args.cursor ?? null },
    });
    return ctx.runMutation(internal.orderStatsBackfill.applyPage, {
      expectedCursor: args.cursor,
      nextCursor: result.continueCursor || undefined,
      isDone: result.isDone,
      orders: result.page,
    });
  },
});
