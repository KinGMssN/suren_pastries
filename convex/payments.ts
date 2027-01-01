import { ConvexError, v } from "convex/values";
import { action, internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { assertOrderStatsReady, isDuplicateProviderEvent, nextRefundTotal, updateOrderStats } from "./orderStats";

function requiredEnv(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new ConvexError("Payment provider is not configured.");
  return value;
}

function basicAuth(key: string, secret: string) {
  return `Basic ${btoa(`${key}:${secret}`)}`;
}

async function hmacSha256(secret: string, value: string) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function safeEqualHex(expected: string, supplied: string) {
  if (!/^[0-9a-f]{64}$/i.test(supplied)) return false;
  let difference = 0;
  for (let i = 0; i < expected.length; i++) difference |= expected.charCodeAt(i) ^ supplied.toLowerCase().charCodeAt(i);
  return difference === 0;
}

export const getCustomerPaymentOrder = internalQuery({
  args: { orderNumber: v.string(), authSubject: v.string() },
  handler: async (ctx, args) => {
    const customer = await ctx.db.query("customers")
      .withIndex("by_authSubject", (q) => q.eq("authSubject", args.authSubject)).unique();
    if (!customer?.active) throw new ConvexError("Customer access is unavailable.");
    const order = await ctx.db.query("orders")
      .withIndex("by_orderNumber", (q) => q.eq("orderNumber", args.orderNumber.trim().toUpperCase())).unique();
    if (!order || order.customerId !== customer._id) throw new ConvexError("Order not found.");
    return { customer, order };
  },
});

export const beginPaymentCreation = internalMutation({
  args: { orderId: v.id("orders") },
  handler: async (ctx, args) => {
    await assertOrderStatsReady(ctx);
    const order = await ctx.db.get(args.orderId);
    if (!order || order.channel !== "online") throw new ConvexError("Online payment is unavailable for this order.");
    if (order.paymentStatus === "paid") return { paid: true, orderNumber: order.orderNumber };
    if (["partially_refunded", "refunded"].includes(order.paymentStatus)) {
      throw new ConvexError("This order has a refund and cannot be charged again.");
    }
    if (order.status !== "accepted" || (order.customCakeDescription && !order.quoteConfirmed)) {
      throw new ConvexError("Payment becomes available after the bakery accepts the order.");
    }
    if (order.razorpayOrderId) return { razorpayOrderId: order.razorpayOrderId, orderNumber: order.orderNumber };
    if (order.paymentCreationStartedAt && Date.now() - order.paymentCreationStartedAt < 30_000) {
      throw new ConvexError("Payment setup is already in progress. Please wait a moment.");
    }
    await ctx.db.patch(order._id, { paymentCreationStartedAt: Date.now(), updatedAt: Date.now() });
    return { orderNumber: order.orderNumber, amountPaise: order.totalPaise };
  },
});

export const saveRazorpayOrder = internalMutation({
  args: { orderId: v.id("orders"), razorpayOrderId: v.string() },
  handler: async (ctx, args) => {
    await assertOrderStatsReady(ctx);
    const order = await ctx.db.get(args.orderId);
    if (!order || order.status !== "accepted" || ["paid", "partially_refunded", "refunded"].includes(order.paymentStatus)) {
      throw new ConvexError("Order is no longer ready for payment.");
    }
    if (order.razorpayOrderId && order.razorpayOrderId !== args.razorpayOrderId) {
      throw new ConvexError("Payment setup changed. Refresh the tracking page.");
    }
    await ctx.db.patch(order._id, {
      razorpayOrderId: args.razorpayOrderId,
      paymentCreationStartedAt: undefined,
      updatedAt: Date.now(),
    });
    return { ok: true };
  },
});

export const clearPaymentCreation = internalMutation({
  args: { orderId: v.id("orders") },
  handler: async (ctx, args) => {
    const order = await ctx.db.get(args.orderId);
    if (order) await ctx.db.patch(order._id, { paymentCreationStartedAt: undefined, updatedAt: Date.now() });
  },
});

export const createPaymentOrder = action({
  args: { orderNumber: v.string() },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity?.subject) throw new ConvexError("Please log in to continue.");
    const { customer, order } = await ctx.runQuery(internal.payments.getCustomerPaymentOrder, {
      orderNumber: args.orderNumber,
      authSubject: identity.subject,
    });
    if (order.paymentStatus === "paid") return { ok: true, payment_status: "paid" };
    if (order.status !== "accepted" || (order.customCakeDescription && !order.quoteConfirmed)) {
      throw new ConvexError("Payment becomes available after the bakery accepts the order.");
    }
    const keyId = requiredEnv("RAZORPAY_KEY_ID");
    const keySecret = requiredEnv("RAZORPAY_KEY_SECRET");
    const begin = await ctx.runMutation(internal.payments.beginPaymentCreation, { orderId: order._id });
    if ("paid" in begin && begin.paid) return { ok: true, payment_status: "paid" };
    let razorpayOrderId = "";
    try {
      if ("razorpayOrderId" in begin && begin.razorpayOrderId) {
        razorpayOrderId = begin.razorpayOrderId;
      } else {
        const response = await fetch("https://api.razorpay.com/v1/orders", {
          method: "POST",
          headers: {
            Authorization: basicAuth(keyId, keySecret),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            amount: order.totalPaise,
            currency: "INR",
            receipt: order.orderNumber,
            notes: { order_number: order.orderNumber },
          }),
          signal: AbortSignal.timeout(15_000),
        });
        const created = await response.json() as { id?: string; amount?: number; currency?: string };
        if (!response.ok || !created.id || created.amount !== order.totalPaise || created.currency !== "INR") {
          throw new ConvexError("Could not start payment. Please try again.");
        }
        razorpayOrderId = created.id;
        await ctx.runMutation(internal.payments.saveRazorpayOrder, { orderId: order._id, razorpayOrderId });
      }
    } catch (error) {
      await ctx.runMutation(internal.payments.clearPaymentCreation, { orderId: order._id });
      if (error instanceof ConvexError) throw error;
      throw new ConvexError("Could not start payment. Please try again.");
    }
    return {
      ok: true,
      key_id: keyId,
      amount: order.totalPaise,
      currency: "INR",
      order_number: order.orderNumber,
      razorpay_order_id: razorpayOrderId,
      customer_name: customer.name,
      customer_phone: customer.phone,
    };
  },
});

export const markCapturedPayment = internalMutation({
  args: {
    orderId: v.id("orders"),
    razorpayOrderId: v.string(),
    paymentId: v.optional(v.string()),
    amountPaise: v.number(),
    currency: v.string(),
  },
  handler: async (ctx, args) => {
    const order = await ctx.db.get(args.orderId);
    if (!order || order.channel !== "online" || order.razorpayOrderId !== args.razorpayOrderId ||
      order.totalPaise !== args.amountPaise || args.currency !== "INR") {
      return { ok: false, outcome: "amount_or_order_mismatch" };
    }
    if (["paid", "partially_refunded", "refunded"].includes(order.paymentStatus)) {
      return { ok: true, outcome: order.razorpayPaymentId === args.paymentId ? "already_paid" : "already_paid" };
    }
    const updatedAt = Date.now();
    await ctx.db.patch(order._id, {
      paymentStatus: "paid",
      razorpayPaymentId: args.paymentId,
      status: ["pending", "accepted"].includes(order.status) ? "preparing" : order.status,
      paymentCreationStartedAt: undefined,
      updatedAt,
    });
    await updateOrderStats(ctx, order, {
      ...order,
      status: ["pending", "accepted"].includes(order.status) ? "preparing" : order.status,
      updatedAt,
    });
    return { ok: true, outcome: "captured" };
  },
});

export const verifyPayment = action({
  args: {
    orderNumber: v.string(),
    razorpayOrderId: v.string(),
    razorpayPaymentId: v.string(),
    razorpaySignature: v.string(),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity?.subject) throw new ConvexError("Please log in to continue.");
    const { order } = await ctx.runQuery(internal.payments.getCustomerPaymentOrder, {
      orderNumber: args.orderNumber, authSubject: identity.subject,
    });
    if (order.razorpayOrderId !== args.razorpayOrderId) throw new ConvexError("Payment order does not match this order.");
    const keyId = requiredEnv("RAZORPAY_KEY_ID");
    const keySecret = requiredEnv("RAZORPAY_KEY_SECRET");
    const webhookSignature = await hmacSha256(keySecret, `${args.razorpayOrderId}|${args.razorpayPaymentId}`);
    if (!safeEqualHex(webhookSignature, args.razorpaySignature)) throw new ConvexError("Payment verification failed.");
    const response = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(args.razorpayPaymentId)}`, {
      headers: { Authorization: basicAuth(keyId, keySecret) },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new ConvexError("Payment provider confirmation is temporarily unavailable.");
    const payment = await response.json() as { order_id?: string; amount?: number; currency?: string; status?: string; id?: string };
    if (payment.order_id !== order.razorpayOrderId || payment.amount !== order.totalPaise || payment.currency !== "INR" || payment.status !== "captured") {
      throw new ConvexError("Payment is not captured for the expected order amount.");
    }
    const result = await ctx.runMutation(internal.payments.markCapturedPayment, {
      orderId: order._id,
      razorpayOrderId: payment.order_id,
      paymentId: payment.id || args.razorpayPaymentId,
      amountPaise: payment.amount,
      currency: payment.currency,
    });
    if (!result.ok) throw new ConvexError("Payment does not match the order total.");
    return { ok: true, payment_status: "paid" };
  },
});

export const processWebhookEvent = internalMutation({
  args: {
    eventId: v.string(), eventType: v.string(), razorpayOrderId: v.optional(v.string()),
    paymentId: v.optional(v.string()), amountPaise: v.optional(v.number()), currency: v.optional(v.string()),
    digest: v.string(),
  },
  handler: async (ctx, args) => {
    const duplicate = await ctx.db.query("paymentWebhookEvents")
      .withIndex("by_providerEventId", (q) => q.eq("providerEventId", args.eventId)).unique();
    if (isDuplicateProviderEvent(duplicate?.providerEventId, args.eventId)) {
      return { duplicate: true, outcome: duplicate?.outcome || "already_processed" };
    }
    let order: Doc<"orders"> | null = null;
    if (args.eventType === "refund.processed" && args.paymentId) {
      order = await ctx.db.query("orders")
        .withIndex("by_razorpayPaymentId", (q) => q.eq("razorpayPaymentId", args.paymentId!)).unique();
    } else if (args.razorpayOrderId) {
      order = await ctx.db.query("orders")
        .withIndex("by_razorpayOrderId", (q) => q.eq("razorpayOrderId", args.razorpayOrderId!)).unique();
    }
    let outcome = "unmatched_order";
    if (order && ["payment.captured", "order.paid"].includes(args.eventType)) {
      if (order.totalPaise === args.amountPaise && args.currency === "INR" && order.channel === "online") {
        if (["paid", "partially_refunded", "refunded"].includes(order.paymentStatus)) {
          if (args.paymentId && !order.razorpayPaymentId) {
            const updatedAt = Date.now();
            await ctx.db.patch(order._id, { razorpayPaymentId: args.paymentId, updatedAt });
            await updateOrderStats(ctx, order, { ...order, updatedAt });
          }
          outcome = "already_paid";
        } else {
          const updatedAt = Date.now();
          const status = ["pending", "accepted"].includes(order.status) ? "preparing" : order.status;
          await ctx.db.patch(order._id, {
            paymentStatus: "paid", razorpayPaymentId: args.paymentId, status,
            paymentCreationStartedAt: undefined, updatedAt,
          });
          await updateOrderStats(ctx, order, { ...order, status, updatedAt });
          outcome = "captured";
        }
      } else outcome = "amount_or_currency_mismatch";
    } else if (order && args.eventType === "refund.processed") {
      const alreadyRefunded = order.refundedPaise || 0;
      const nextRefunded = nextRefundTotal(alreadyRefunded, args.amountPaise || 0, order.totalPaise);
      if (args.currency === "INR" && nextRefunded !== null &&
        ["paid", "partially_refunded"].includes(order.paymentStatus)) {
        const refundedPaise = nextRefunded;
        const paymentStatus = refundedPaise === order.totalPaise ? "refunded" : "partially_refunded";
        const updatedAt = Date.now();
        await ctx.db.patch(order._id, { refundedPaise, paymentStatus, updatedAt });
        await updateOrderStats(ctx, order, { ...order, refundedPaise, updatedAt });
        outcome = paymentStatus;
      } else outcome = "refund_amount_or_status_mismatch";
    } else if (order && args.eventType === "payment.failed") {
      if (!["paid", "partially_refunded", "refunded"].includes(order.paymentStatus)) {
        const updatedAt = Date.now();
        await ctx.db.patch(order._id, { paymentStatus: "failed", updatedAt });
        await updateOrderStats(ctx, order, { ...order, updatedAt });
        outcome = "failed";
      } else outcome = "already_paid";
    }
    await ctx.db.insert("paymentWebhookEvents", {
      providerEventId: args.eventId.slice(0, 120),
      eventType: args.eventType.slice(0, 40),
      razorpayOrderId: args.razorpayOrderId,
      orderId: order?._id,
      bodyDigest: args.digest,
      receivedAt: Date.now(),
      processedAt: Date.now(),
      outcome,
    });
    return { duplicate: false, outcome };
  },
});

export const listStalePayments = internalQuery({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - 5 * 60 * 1000;
    const candidates = await Promise.all(["pending", "accepted"].map((status) =>
      ctx.db.query("orders")
        .withIndex("by_channel_status_createdAt", (q) => q.eq("channel", "online").eq("status", status as "pending" | "accepted"))
        .order("desc").take(100),
    ));
    return candidates.flat().filter((order) =>
      order.paymentStatus === "pending" && order.razorpayOrderId && order.updatedAt < cutoff,
    ).slice(0, 50).map((order) => ({
      orderId: order._id, razorpayOrderId: order.razorpayOrderId!,
      orderNumber: order.orderNumber, totalPaise: order.totalPaise,
    }));
  },
});

export const reconcilePendingPayments = internalAction({
  args: {},
  handler: async (ctx) => {
    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keyId || !keySecret) return { checked: 0, reconciled: 0, configured: false };
    const orders = await ctx.runQuery(internal.payments.listStalePayments, {});
    let reconciled = 0;
    for (const order of orders) {
      try {
        const response = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(order.razorpayOrderId)}/payments`, {
          headers: { Authorization: basicAuth(keyId, keySecret) },
          signal: AbortSignal.timeout(12_000),
        });
        if (!response.ok) continue;
        const data = await response.json() as { items?: Array<{ id?: string; order_id?: string; amount?: number; currency?: string; status?: string }> };
        const captured = data.items?.find((payment) => payment.status === "captured" &&
          payment.order_id === order.razorpayOrderId && payment.amount === order.totalPaise && payment.currency === "INR");
        if (!captured) continue;
        const result = await ctx.runMutation(internal.payments.markCapturedPayment, {
          orderId: order.orderId, razorpayOrderId: order.razorpayOrderId,
          paymentId: captured.id, amountPaise: captured.amount!, currency: captured.currency!,
        });
        if (result.ok) reconciled++;
      } catch {
        // A later scheduled run will retry transient provider failures.
      }
    }
    return { checked: orders.length, reconciled, configured: true };
  },
});
