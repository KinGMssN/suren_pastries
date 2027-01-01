import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { isCompleteCustomerProfile, requireCustomer, requireIdentity } from "./authz";

function normalizePhone(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (!/^[+\d\s().-]+$/.test(value.trim())) return null;
  let digits = value.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  return /^\d{10}$/.test(digits) ? digits : null;
}

function identityClaims(identity: Awaited<ReturnType<typeof requireIdentity>>) {
  const claims = identity as typeof identity & {
    email?: string;
    email_address?: string;
    full_name?: string;
    given_name?: string;
    family_name?: string;
  };
  return {
    email: (claims.email || claims.email_address || "").trim().slice(0, 254),
    name: (claims.name || claims.full_name || [claims.given_name, claims.family_name].filter(Boolean).join(" "))
      .trim().slice(0, 120),
  };
}

function validName(value: string) {
  return value.length >= 2 && value.length <= 120 &&
    /^[\p{L}\p{M}]+(?:[ '\u2019.-][\p{L}\p{M}]+)*$/u.test(value);
}

function validEmail(value: string) {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function normalizedAddress(args: {
  label: string;
  address_line: string;
  city: string;
  pincode: string;
}) {
  const label = args.label.trim().slice(0, 40) || "Home";
  const addressLine = args.address_line.trim();
  const city = args.city.trim();
  const pincode = args.pincode.trim();
  if (!addressLine || addressLine.length > 300 || city.length > 80 || !/^\d{0,12}$/.test(pincode)) {
    throw new ConvexError("Enter a valid delivery address.");
  }
  return { label, addressLine, city, pincode };
}

function money(paise: number) {
  const rupees = paise / 100;
  return Number.isInteger(rupees) ? rupees : rupees.toFixed(2);
}

export const completeProfile = mutation({
  args: { name: v.string(), phone: v.string() },
  handler: async (ctx, args) => {
    const identity = await requireIdentity(ctx);
    const claims = identityClaims(identity);
    const name = args.name.trim();
    const phone = normalizePhone(args.phone);
    if (!validName(name)) throw new ConvexError("Enter your full name.");
    if (!phone) throw new ConvexError("Enter a valid 10-digit phone number.");
    if (!claims.email || !validEmail(claims.email)) {
      throw new ConvexError("Your Google email could not be read from Clerk. Please contact support.");
    }

    const existing = await ctx.db
      .query("customers")
      .withIndex("by_authSubject", (q) => q.eq("authSubject", identity.subject))
      .unique();
    const phoneOwner = await ctx.db
      .query("customers")
      .withIndex("by_phone", (q) => q.eq("phone", phone))
      .unique();
    if (phoneOwner && phoneOwner._id !== existing?._id) {
      throw new ConvexError("This phone number is already linked to another account.");
    }
    if (existing) {
      if (!existing.active) throw new ConvexError("Customer access is unavailable.");
      await ctx.db.patch(existing._id, { email: claims.email, phone, name });
      return { id: existing._id, email: claims.email, phone, name };
    }
    const id = await ctx.db.insert("customers", {
      authSubject: identity.subject,
      email: claims.email,
      phone,
      name,
      createdAt: Date.now(),
      active: true,
    });
    return { id, email: claims.email, phone, name };
  },
});

export const syncProfileEmail = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await requireIdentity(ctx);
    const email = identityClaims(identity).email;
    if (!email || !validEmail(email)) return { updated: false };
    const existing = await ctx.db
      .query("customers")
      .withIndex("by_authSubject", (q) => q.eq("authSubject", identity.subject))
      .unique();
    if (!existing?.active || existing.email === email) return { updated: false };
    await ctx.db.patch(existing._id, { email });
    return { updated: true };
  },
});

export const getMe = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return { authenticated: false, needsRegistration: false, customer: null };
    const claims = identityClaims(identity);
    const customer = await ctx.db
      .query("customers")
      .withIndex("by_authSubject", (q) => q.eq("authSubject", identity.subject))
      .unique();
    if (customer && !customer.active) {
      return { authenticated: false, needsRegistration: false, customer: null };
    }
    if (!customer) {
      return {
        authenticated: false,
        needsRegistration: true,
        email: claims.email,
        customer: null,
      };
    }
    const profile = {
      id: customer._id,
      name: customer.name,
      phone: customer.phone,
      email: customer.email || claims.email,
    };
    const complete = isCompleteCustomerProfile({ ...customer, email: profile.email });
    return {
      authenticated: complete,
      needsRegistration: !complete,
      email: claims.email,
      customer: profile,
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
    const { label, addressLine, city, pincode } = normalizedAddress(args);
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
  args: {
    id: v.number(),
    label: v.optional(v.string()),
    address_line: v.optional(v.string()),
    city: v.optional(v.string()),
    pincode: v.optional(v.string()),
    is_default: v.boolean(),
  },
  handler: async (ctx, args) => {
    const { customer } = await requireCustomer(ctx);
    const address = await ctx.db
      .query("customerAddresses")
      .withIndex("by_legacyId", (q) => q.eq("legacyId", args.id))
      .unique();
    if (!address || address.customerId !== customer._id) throw new ConvexError("Address not found.");
    const { label, addressLine, city, pincode } = normalizedAddress({
      label: args.label ?? address.label,
      address_line: args.address_line ?? address.addressLine,
      city: args.city ?? address.city,
      pincode: args.pincode ?? address.pincode,
    });
    if (args.is_default) {
      const addresses = await ctx.db
        .query("customerAddresses")
        .withIndex("by_customer", (q) => q.eq("customerId", customer._id))
        .take(100);
      for (const row of addresses) {
        if (row.isDefault) await ctx.db.patch(row._id, { isDefault: false });
      }
    }
    await ctx.db.patch(address._id, {
      label,
      addressLine,
      city,
      pincode,
      isDefault: args.is_default,
    });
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
