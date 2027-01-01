import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { requireDeliverySession } from "./authz";
import { updateOrderStats } from "./orderStats";
import { sha256, newSecureToken, verifyPassword } from "./passwords";

const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 5;

function normalizePhone(value: string) {
  let digits = value.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  return /^\d{10}$/.test(digits) ? digits : null;
}

function money(paise: number) {
  return Number((paise / 100).toFixed(2));
}

async function deliveryOrderPayload(ctx: QueryCtx, order: Doc<"orders">) {
  const items = await ctx.db.query("orderItems")
    .withIndex("by_order", (q) => q.eq("orderId", order._id)).take(50);
  return {
    id: order.legacyId || 0,
    order_number: order.orderNumber,
    customer_name: order.customerName || "Customer",
    customer_phone: order.customerPhone || "",
    channel: order.channel,
    status: order.status,
    total: money(order.totalPaise),
    delivery_address_id: order.deliveryAddressId ?? null,
    delivery_address: order.deliveryAddress || "",
    delivery_city: order.deliveryCity || "",
    delivery_pincode: order.deliveryPincode || "",
    cod_collected: order.codCollected,
    items: items.map((item) => ({ name: item.name, qty: item.quantity, price: money(item.pricePaise) })),
  };
}

async function revokeSessions(ctx: MutationCtx, deliveryPersonId: Doc<"deliveryPeople">["_id"], now: number) {
  const sessions = await ctx.db.query("deliverySessions")
    .withIndex("by_deliveryPerson_active", (q) => q.eq("deliveryPersonId", deliveryPersonId).eq("active", true)).take(1000);
  for (const session of sessions) {
    await ctx.db.patch(session._id, { active: false, revokedAt: now });
  }
}

export const login = mutation({
  args: { name: v.string(), phone: v.string(), password: v.string() },
  handler: async (ctx, args) => {
    const name = args.name.trim();
    const phone = normalizePhone(args.phone);
    if (!phone || name.length < 2 || name.length > 120 || args.password.length < 1 || args.password.length > 256) {
      throw new ConvexError("Invalid name, mobile number, or password.");
    }

    const now = Date.now();
    const keyHash = await sha256(phone);
    const bucket = await ctx.db.query("rateLimitBuckets")
      .withIndex("by_key_action", (q) => q.eq("keyHash", keyHash).eq("action", "delivery-login")).first();
    if (bucket && bucket.expiresAt > now && bucket.count >= MAX_LOGIN_ATTEMPTS) {
      throw new ConvexError("Invalid name, mobile number, or password.");
    }
    if (bucket && bucket.expiresAt > now) {
      await ctx.db.patch(bucket._id, { count: bucket.count + 1 });
    } else if (bucket) {
      await ctx.db.patch(bucket._id, { count: 1, windowStartedAt: now, expiresAt: now + LOGIN_WINDOW_MS });
    } else {
      await ctx.db.insert("rateLimitBuckets", {
        keyHash, action: "delivery-login", windowStartedAt: now, count: 1, expiresAt: now + LOGIN_WINDOW_MS,
      });
    }

    const person = await ctx.db.query("deliveryPeople")
      .withIndex("by_phone", (q) => q.eq("phone", phone)).unique();
    const nameMatches = person?.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase();
    const storedHash = person?.passwordHash;
    const storedSalt = person?.passwordSalt;
    const hasPassword = Boolean(storedHash && storedSalt);
    const passwordMatches = storedHash && storedSalt && nameMatches
      ? await verifyPassword(args.password, storedSalt, storedHash)
      : false;
    if (!hasPassword || !nameMatches) await verifyPassword(args.password, "00".repeat(16), "00".repeat(32));
    if (!person?.active || !passwordMatches) {
      throw new ConvexError("Invalid name, mobile number, or password.");
    }

    if (bucket) await ctx.db.delete(bucket._id);
    await revokeSessions(ctx, person._id, now);
    const token = newSecureToken();
    await ctx.db.insert("deliverySessions", {
      tokenHash: await sha256(token),
      deliveryPersonId: person._id,
      active: true,
      createdAt: now,
      expiresAt: now + SESSION_LIFETIME_MS,
    });
    return { token, expiresAt: now + SESSION_LIFETIME_MS, name: person.name };
  },
});

export const revokeSession = mutation({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    if (!/^[a-f0-9]{64}$/.test(args.token)) return { ok: true };
    const tokenHash = await sha256(args.token);
    const session = await ctx.db.query("deliverySessions")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash)).unique();
    if (session?.active) await ctx.db.patch(session._id, { active: false, revokedAt: Date.now() });
    return { ok: true };
  },
});

export const pruneExpiredAuthState = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const [sessions, buckets] = await Promise.all([
      ctx.db.query("deliverySessions")
        .withIndex("by_expiresAt", (q) => q.lt("expiresAt", now)).take(500),
      ctx.db.query("rateLimitBuckets")
        .withIndex("by_expiresAt", (q) => q.lt("expiresAt", now)).take(500),
    ]);
    for (const row of sessions) await ctx.db.delete(row._id);
    for (const row of buckets) await ctx.db.delete(row._id);
    return { sessions: sessions.length, buckets: buckets.length };
  },
});

export const listOrders = query({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const { deliveryPerson } = await requireDeliverySession(ctx, args.token);
    const rows = await ctx.db.query("orders")
      .withIndex("by_deliveryPerson", (q) => q.eq("deliveryPersonId", deliveryPerson._id))
      .order("desc").take(200);
    return Promise.all(rows.map((order) => deliveryOrderPayload(ctx, order)));
  },
});

export const getOrder = query({
  args: { id: v.number(), token: v.string() },
  handler: async (ctx, args) => {
    const { deliveryPerson } = await requireDeliverySession(ctx, args.token);
    const order = await ctx.db.query("orders").withIndex("by_legacyId", (q) => q.eq("legacyId", args.id)).unique();
    if (!order || order.deliveryPersonId !== deliveryPerson._id) throw new ConvexError("Order not found.");
    return deliveryOrderPayload(ctx, order);
  },
});

export const markDelivered = mutation({
  args: { id: v.number(), codCollected: v.boolean(), token: v.string() },
  handler: async (ctx, args) => {
    const { deliveryPerson } = await requireDeliverySession(ctx, args.token);
    const order = await ctx.db.query("orders").withIndex("by_legacyId", (q) => q.eq("legacyId", args.id)).unique();
    if (!order || order.deliveryPersonId !== deliveryPerson._id) throw new ConvexError("Order is not assigned to this delivery person.");
    if (order.status !== "ready") throw new ConvexError("Only ready orders can be marked delivered.");
    if (order.channel === "whatsapp") throw new ConvexError("Payment verification is not configured for this order.");
    if (order.channel === "online" && !["paid", "partially_refunded"].includes(order.paymentStatus)) throw new ConvexError("Payment must be verified before fulfilling this order.");
    if (order.channel === "cod" && !args.codCollected) throw new ConvexError("Confirm that the COD payment was collected.");
    const now = Date.now();
    await ctx.db.patch(order._id, {
      status: "delivered", deliveredAt: now, codCollected: order.channel === "cod",
      activeCustomerKey: undefined, updatedAt: now,
    });
    await updateOrderStats(ctx, order, { ...order, status: "delivered", updatedAt: now });
    await ctx.db.insert("auditLogs", {
      actorSubject: deliveryPerson._id, actorRole: "delivery_person", action: "order.status.update",
      resourceType: "order", resourceId: order.orderNumber, outcome: "ready->delivered", createdAt: now,
    });
    return { ok: true };
  },
});
