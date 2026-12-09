import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireCustomer, requireIdentity } from "./authz";

function normalizePhone(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let digits = value.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  return /^\d{10}$/.test(digits) ? digits : null;
}

function identityClaims(identity: Awaited<ReturnType<typeof requireIdentity>>) {
  const claims = identity as typeof identity & {
    phone_number?: string;
    phone_number_verified?: boolean;
    full_name?: string;
  };
  return {
    phone: normalizePhone(claims.phone_number),
    phoneVerified: claims.phone_number_verified === true,
    name: (claims.name || claims.full_name || "").trim().slice(0, 120),
  };
}

function money(paise: number) {
  const rupees = paise / 100;
  return Number.isInteger(rupees) ? rupees : rupees.toFixed(2);
}

export const ensureProfile = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await requireIdentity(ctx);
    const claims = identityClaims(identity);
    if (!claims.phone || !claims.phoneVerified || !claims.name) {
      throw new ConvexError("Verify your phone number and name with sign-in before continuing.");
    }
    const existing = await ctx.db
      .query("customers")
      .withIndex("by_authSubject", (q) => q.eq("authSubject", identity.subject))
      .unique();
    const phoneOwner = await ctx.db
      .query("customers")
      .withIndex("by_phone", (q) => q.eq("phone", claims.phone!))
      .unique();
    if (phoneOwner && phoneOwner._id !== existing?._id) {
      throw new ConvexError("This phone number is already linked to another account.");
    }
    if (existing) {
      if (!existing.active) throw new ConvexError("Customer access is unavailable.");
      await ctx.db.patch(existing._id, { phone: claims.phone, name: claims.name });
      return { id: existing._id, phone: claims.phone, name: claims.name };
    }
    const id = await ctx.db.insert("customers", {
      authSubject: identity.subject,
      phone: claims.phone,
      name: claims.name,
      createdAt: Date.now(),
      phoneVerifiedAt: Date.now(),
      active: true,
    });
    return { id, phone: claims.phone, name: claims.name };
  },
});

export const getMe = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return { authenticated: false, customer: null };
    const customer = await ctx.db
      .query("customers")
      .withIndex("by_authSubject", (q) => q.eq("authSubject", identity.subject))
      .unique();
    if (!customer?.active) return { authenticated: false, customer: null };
    return {
      authenticated: true,
      customer: { id: customer._id, phone: customer.phone, name: customer.name },
    };
  },
});

export const listAddresses = query({
  args: {},
  handler: async (ctx) => {
    const { customer } = await requireCustomer(ctx);
    const rows = await ctx.db
      .query("customerAddresses")
      .withIndex("by_customer_default", (q) => q.eq("customerId", customer._id))
      .take(100);
    return rows.sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || b.createdAt - a.createdAt)
      .map((row) => ({
        id: row.legacyId,
        label: row.label,
        address_line: row.addressLine,
        city: row.city,
        pincode: row.pincode,
        is_default: row.isDefault,
      }));
  },
});

export const addAddress = mutation({
  args: {
    label: v.string(),
    address_line: v.string(),
    city: v.string(),
    pincode: v.string(),
    is_default: v.boolean(),
  },
  handler: async (ctx, args) => {
    const { customer } = await requireCustomer(ctx);
    const label = args.label.trim().slice(0, 40) || "Home";
    const addressLine = args.address_line.trim();
    const city = args.city.trim();
    const pincode = args.pincode.trim();
    if (!addressLine || addressLine.length > 300 || city.length > 80 || !/^\d{0,12}$/.test(pincode)) {
      throw new ConvexError("Enter a valid delivery address.");
    }
    const existing = await ctx.db
      .query("customerAddresses")
      .withIndex("by_customer", (q) => q.eq("customerId", customer._id))
      .take(100);
    if (existing.length >= 20) throw new ConvexError("You can save up to 20 addresses.");
    const makeDefault = args.is_default || existing.length === 0;
    if (makeDefault) {
      for (const address of existing) {
        if (address.isDefault) await ctx.db.patch(address._id, { isDefault: false });
      }
    }
    const legacyId = Math.floor(Date.now() * 100 + Math.random() * 100);
    await ctx.db.insert("customerAddresses", {
      customerId: customer._id,
      legacyId,
      label,
      addressLine,
      city,
      pincode,
      isDefault: makeDefault,
      createdAt: Date.now(),
    });
    return { ok: true, id: legacyId };
  },
});

export const updateAddress = mutation({
  args: { id: v.number(), is_default: v.boolean() },
  handler: async (ctx, args) => {
    const { customer } = await requireCustomer(ctx);
    const address = await ctx.db
      .query("customerAddresses")
      .withIndex("by_legacyId", (q) => q.eq("legacyId", args.id))
      .unique();
    if (!address || address.customerId !== customer._id) throw new ConvexError("Address not found.");
    if (args.is_default) {
      const addresses = await ctx.db
        .query("customerAddresses")
        .withIndex("by_customer", (q) => q.eq("customerId", customer._id))
        .take(100);
      for (const row of addresses) {
        if (row.isDefault) await ctx.db.patch(row._id, { isDefault: false });
      }
    }
    await ctx.db.patch(address._id, { isDefault: args.is_default });
    return { ok: true };
  },
});

export const deleteAddress = mutation({
  args: { id: v.number() },
  handler: async (ctx, args) => {
    const { customer } = await requireCustomer(ctx);
    const address = await ctx.db
      .query("customerAddresses")
      .withIndex("by_legacyId", (q) => q.eq("legacyId", args.id))
      .unique();
    if (!address || address.customerId !== customer._id) throw new ConvexError("Address not found.");
    await ctx.db.delete(address._id);
    return { ok: true };
  },
});

export const activeOrder = query({
  args: {},
  handler: async (ctx) => {
    const { customer } = await requireCustomer(ctx);
    const rows = await ctx.db
      .query("orders")
      .withIndex("by_customer_createdAt", (q) => q.eq("customerId", customer._id))
      .order("desc")
      .take(100);
    const order = rows.find((row) => !["delivered", "rejected"].includes(row.status));
    return {
      ok: true,
      active_order: order ? { order_number: order.orderNumber, status: order.status } : null,
    };
  },
});

export const orderHistory = query({
  args: { page: v.number() },
  handler: async (ctx, args) => {
    const { customer } = await requireCustomer(ctx);
    const page = Math.max(1, Math.min(10, Math.floor(args.page)));
    const rows = await ctx.db
      .query("orders")
      .withIndex("by_customer_createdAt", (q) => q.eq("customerId", customer._id))
      .order("desc")
      .take(page * 21);
    const pageRows = rows.slice((page - 1) * 20, page * 20);
    return {
      hasMore: rows.length > page * 20,
      orders: await Promise.all(pageRows.map(async (order) => {
        const items = await ctx.db.query("orderItems")
          .withIndex("by_order", (q) => q.eq("orderId", order._id))
          .take(50);
        return {
          order_number: order.orderNumber,
          status: order.status,
          custom_cake_details: order.customCakeDescription
            ? { description: order.customCakeDescription, required_date: order.customCakeDeliveryDate }
            : null,
          created_at: new Date(order.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }),
          total: money(order.totalPaise),
          items: items.map((item) => ({ qty: item.quantity, name: item.name })),
        };
      })),
    };
  },
});

export const deleteAccount = mutation({
  args: {},
  handler: async (ctx) => {
    const { customer } = await requireCustomer(ctx);
    const orders = await ctx.db
      .query("orders")
      .withIndex("by_customer_createdAt", (q) => q.eq("customerId", customer._id))
      .take(1000);
    if (orders.some((order) => !["delivered", "rejected"].includes(order.status))) {
      throw new ConvexError("An active order is still being processed. Contact the bakery to delete your account.");
    }
    for (const order of orders) {
      await ctx.db.patch(order._id, {
        customerId: undefined,
        customerName: undefined,
        customerPhone: undefined,
        deliveryAddress: undefined,
        deliveryCity: undefined,
        deliveryPincode: undefined,
        activeCustomerKey: undefined,
        razorpayPaymentId: undefined,
      });
    }
    const addresses = await ctx.db
      .query("customerAddresses")
      .withIndex("by_customer", (q) => q.eq("customerId", customer._id))
      .take(100);
    for (const address of addresses) await ctx.db.delete(address._id);
    await ctx.db.delete(customer._id);
    return { ok: true };
  },
});
