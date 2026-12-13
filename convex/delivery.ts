import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { requireDeliveryPerson, requireIdentity } from "./authz";

function verifiedPhone(identity: Awaited<ReturnType<typeof requireIdentity>>) {
  const claims = identity as typeof identity & { phone_number?: string; phone_number_verified?: boolean };
  if (claims.phone_number_verified !== true || typeof claims.phone_number !== "string") return null;
  let digits = claims.phone_number.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  return /^\d{10}$/.test(digits) ? digits : null;
}

function money(paise: number) {
  return Number((paise / 100).toFixed(2));
}

async function deliveryOrderPayload(ctx: QueryCtx, order: Doc<"orders">) {
  const [items, person] = await Promise.all([
    ctx.db.query("orderItems").withIndex("by_order", (q) => q.eq("orderId", order._id)).take(50),
    order.deliveryPersonId ? ctx.db.get(order.deliveryPersonId) : null,
  ]);
  return {
    id: order.legacyId || 0,
    order_number: order.orderNumber,
    customer_name: order.customerName || "Customer",
    customer_phone: order.customerPhone || "",
    channel: order.channel,
    status: order.status,
    payment_status: order.paymentStatus,
    total: money(order.totalPaise),
    delivery_address_id: order.deliveryAddressId ?? null,
    delivery_address: order.deliveryAddress || "",
    delivery_city: order.deliveryCity || "",
    delivery_pincode: order.deliveryPincode || "",
    delivery_person: person?.name || null,
    cod_collected: order.codCollected,
    items: items.map((item) => ({ name: item.name, qty: item.quantity, price: money(item.pricePaise) })),
  };
}

export const ensureProfile = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await requireIdentity(ctx);
    const phone = verifiedPhone(identity);
    if (!phone) throw new ConvexError("Sign in with a verified phone number assigned to you by the bakery.");
    const linked = await ctx.db.query("deliveryPeople")
      .withIndex("by_authSubject", (q) => q.eq("authSubject", identity.subject)).unique();
    const phoneOwner = await ctx.db.query("deliveryPeople")
      .withIndex("by_phone", (q) => q.eq("phone", phone)).unique();
    if (linked && linked.phone !== phone) throw new ConvexError("Your verified phone no longer matches the delivery roster. Contact the bakery administrator.");
    if (!phoneOwner) throw new ConvexError("This verified phone is not on the delivery roster. Contact the bakery administrator.");
    if (phoneOwner.authSubject && phoneOwner.authSubject !== identity.subject) {
      throw new ConvexError("This delivery phone is linked to another sign-in account.");
    }
    if (phoneOwner.authSubject !== identity.subject || !phoneOwner.phoneVerified) {
      await ctx.db.patch(phoneOwner._id, { authSubject: identity.subject, phoneVerified: true });
    }
    return { name: phoneOwner.name, active: phoneOwner.active, phoneVerified: true };
  },
});

export const listOrders = query({
  args: {},
  handler: async (ctx) => {
    const { deliveryPerson } = await requireDeliveryPerson(ctx);
    const rows = await ctx.db.query("orders")
      .withIndex("by_deliveryPerson_status", (q) => q.eq("deliveryPersonId", deliveryPerson._id).eq("status", "ready"))
      .order("asc").take(200);
    return Promise.all(rows.map(async (order) => deliveryOrderPayload(ctx, order)));
  },
});

export const getOrder = query({
  args: { id: v.number() },
  handler: async (ctx, args) => {
    const { deliveryPerson } = await requireDeliveryPerson(ctx);
    const order = await ctx.db.query("orders").withIndex("by_legacyId", (q) => q.eq("legacyId", args.id)).unique();
    if (!order || order.deliveryPersonId !== deliveryPerson._id) throw new ConvexError("Order not found.");
    return deliveryOrderPayload(ctx, order);
  },
});

export const markDelivered = mutation({
  args: { id: v.number(), codCollected: v.boolean() },
  handler: async (ctx, args) => {
    const { identity, deliveryPerson } = await requireDeliveryPerson(ctx);
    const order = await ctx.db.query("orders").withIndex("by_legacyId", (q) => q.eq("legacyId", args.id)).unique();
    if (!order || order.deliveryPersonId !== deliveryPerson._id) throw new ConvexError("Order is not assigned to this delivery person.");
    if (order.status !== "ready") throw new ConvexError("Only ready orders can be marked delivered.");
    if (order.channel === "whatsapp") throw new ConvexError("Payment verification is not configured for this order.");
    if (order.channel === "online" && order.paymentStatus !== "paid") throw new ConvexError("Payment must be verified before fulfilling this order.");
    if (order.channel === "cod" && !args.codCollected) throw new ConvexError("Confirm that the COD payment was collected.");
    const now = Date.now();
    await ctx.db.patch(order._id, {
      status: "delivered", deliveredAt: now, codCollected: order.channel === "cod",
      activeCustomerKey: undefined, updatedAt: now,
    });
    await ctx.db.insert("auditLogs", {
      actorSubject: identity.subject, actorRole: "delivery_person", action: "order.status.update",
      resourceType: "order", resourceId: order.orderNumber, outcome: "ready->delivered", createdAt: now,
    });
    return { ok: true };
  },
});
