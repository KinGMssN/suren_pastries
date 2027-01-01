import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { action, internalMutation, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { requireAdmin, requireIdentity } from "./authz";
import { hashPassword } from "./passwords";
import { resetOrderStats, updateOrderStats } from "./orderStats";

const orderStatus = v.union(
  v.literal("pending"), v.literal("accepted"), v.literal("preparing"),
  v.literal("ready"), v.literal("delivered"), v.literal("rejected"),
);

function money(paise: number) {
  return Number((paise / 100).toFixed(2));
}

function timestamp(value: number | undefined) {
  return value ? new Date(value).toISOString() : null;
}

function newLegacyId() {
  return Math.floor(Date.now() * 1000 + Math.random() * 1000);
}

async function orderPayload(ctx: QueryCtx, order: Doc<"orders">) {
  const [items, person, customer] = await Promise.all([
    ctx.db.query("orderItems").withIndex("by_order", (q) => q.eq("orderId", order._id)).take(50),
    order.deliveryPersonId ? ctx.db.get(order.deliveryPersonId) : null,
    order.customerId ? ctx.db.get(order.customerId) : null,
  ]);
  return {
    id: order.legacyId || 0,
    order_number: order.orderNumber,
    customer_name: order.customerName || "Deleted customer",
    customer_phone: order.customerPhone || "",
    customer_email: customer?.email || "",
    channel: order.channel,
    status: order.status,
    payment_status: order.paymentStatus,
    custom_cake_details: order.customCakeDescription ? {
      description: order.customCakeDescription,
      required_date: order.customCakeDeliveryDate ? new Date(order.customCakeDeliveryDate).toISOString().slice(0, 10) : "",
      has_reference_image: Boolean(order.customCakeReferenceStorageId),
    } : null,
    quote_confirmed: order.quoteConfirmed,
    subtotal: money(order.subtotalPaise),
    delivery_fee: money(order.deliveryFeePaise),
    tax: money(order.taxPaise),
    discount: money(order.discountPaise),
    total: money(order.totalPaise),
    item_count: items.reduce((sum, item) => sum + item.quantity, 0),
    created_at: new Date(order.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }),
    updated_at: new Date(order.updatedAt).toISOString(),
    delivery_address_id: order.deliveryAddressId ?? null,
    delivery_address: order.deliveryAddress || "",
    delivery_city: order.deliveryCity || "",
    delivery_pincode: order.deliveryPincode || "",
    delivery_person: person?.name || null,
    delivery_person_id: person?.legacyId || null,
    delivered_at: order.deliveredAt ? new Date(order.deliveredAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : null,
    cod_collected: order.codCollected,
    items: items.map((item) => ({
      name: item.name,
      qty: item.quantity,
      price: money(item.pricePaise),
      addons: item.addons,
      size_name: item.sizeName,
    })),
  };
}

export const stats = query({
  args: {},
  handler: async (ctx) => {
    const { identity, admin } = await requireAdmin(ctx, ["super_admin", "menu_admin"]);
    const aggregate = await ctx.db.query("orderStats")
      .withIndex("by_key", (q) => q.eq("key", "all")).unique();
    const menuItems = await ctx.db.query("menuItems").take(500);
    const recentRows = await ctx.db.query("orders").order("desc").take(6);
    const recent = await Promise.all(recentRows.map((order) => orderPayload(ctx, order)));
    const days = await ctx.db.query("orderStatsDaily").withIndex("by_day").order("desc").take(7);
    const lastExport = await ctx.db.query("dashboardExportLogs")
      .withIndex("by_admin_time", (q) => q.eq("adminSubject", identity.subject)).order("desc").first();
    return {
      stats_ready: aggregate?.state === "ready",
      can_initialize: admin.role === "super_admin",
      total_orders: aggregate?.totalOrders || 0,
      pending_orders: aggregate?.pendingOrders || 0,
      revenue: money(aggregate?.grossRevenuePaise || 0),
      net_revenue: money(aggregate?.netRevenuePaise || 0),
      refunded_total: money(aggregate?.refundedPaise || 0),
      menu_count: menuItems.length,
      daily: days.reverse().map((day) => ({ label: day.day, count: day.orders, net_revenue: money(day.netRevenuePaise) })),
      recent_orders: recent,
      timestamps: { last_updated_at: timestamp(aggregate?.lastUpdatedAt), last_download_at: timestamp(lastExport?.createdAt) },
    };
  },
});

export const initializeOrderStats = mutation({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx, ["super_admin"]);
    let aggregate = await ctx.db.query("orderStats")
      .withIndex("by_key", (q) => q.eq("key", "all")).unique();
    if (aggregate?.state === "ready") return { state: "ready" };
    if (!aggregate) {
      const now = Date.now();
      const empty = resetOrderStats().totals;
      const id = await ctx.db.insert("orderStats", {
        key: "all", state: "backfilling", ...empty, initializedAt: now,
      });
      aggregate = await ctx.db.get(id);
    }
    await ctx.scheduler.runAfter(0, internal.orderStatsBackfill.run, {
      cursor: aggregate?.backfillCursor,
    });
    return { state: "backfilling" };
  },
});
export const recordDashboardExport = mutation({
  args: {},
  handler: async (ctx) => {
    const { identity, admin } = await requireAdmin(ctx, ["super_admin", "menu_admin"]);
    const now = Date.now();
    await ctx.db.insert("dashboardExportLogs", {
      adminSubject: identity.subject, exportType: "dashboard-json", createdAt: now,
    });
    await ctx.db.insert("auditLogs", {
      actorSubject: identity.subject, actorRole: admin.role, action: "dashboard.export",
      resourceType: "dashboard", outcome: "json", createdAt: now,
    });
    return { ok: true };
  },
});

export const exportOrdersPage = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, ["super_admin", "menu_admin"]);
    const page = await ctx.db.query("orders").order("desc").paginate(args.paginationOpts);
    const rows = await Promise.all(page.page.map(async (order) => {
      const items = await ctx.db.query("orderItems").withIndex("by_order", (q) => q.eq("orderId", order._id)).take(50);
      return {
        order_number: order.orderNumber,
        customer_name: order.customerName || "Deleted customer",
        item_count: items.reduce((sum, item) => sum + item.quantity, 0),
        total: money(order.totalPaise),
        status: order.status,
        created_at: new Date(order.createdAt).toISOString(),
        updated_at: new Date(order.updatedAt).toISOString(),
        delivered_at: order.deliveredAt ? new Date(order.deliveredAt).toISOString() : null,
        items: items.map((item) => ({
          name: item.name, quantity: item.quantity, unit_price: money(item.pricePaise),
          line_total: money(item.pricePaise * item.quantity),
        })),
      };
    }));
    return { page: rows, continueCursor: page.continueCursor, isDone: page.isDone };
  },
});

export const listOrders = query({
  args: { page: v.number(), status: v.optional(orderStatus) },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, ["super_admin", "menu_admin"]);
    const page = Math.max(1, Math.min(200, Math.floor(args.page)));
    const limit = Math.min(page * 50 + 1, 10000);
    const rows = args.status
      ? await ctx.db.query("orders").withIndex("by_status_createdAt", (q) => q.eq("status", args.status!)).order("desc").take(limit)
      : await ctx.db.query("orders").order("desc").take(limit);
    const pageRows = rows.slice((page - 1) * 50, page * 50);
    return { orders: await Promise.all(pageRows.map((order) => orderPayload(ctx, order))), hasMore: rows.length > page * 50 };
  },
});

export const listMenu = query({
  args: { page: v.number() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, ["super_admin", "menu_admin"]);
    const page = Math.max(1, Math.min(100, Math.floor(args.page)));
    const categories = await ctx.db.query("categories").withIndex("by_sortOrder").take(100);
    const all = [];
    for (const category of categories) {
      const items = await ctx.db.query("menuItems")
        .withIndex("by_category", (q) => q.eq("categoryId", category._id))
        .take(200);
      all.push(...items.sort((a, b) => a.legacyId - b.legacyId).map((item) => ({ item, category })));
    }
    const start = (page - 1) * 50;
    const rows = all.slice(start, start + 51);
    const rendered = await Promise.all(rows.slice(0, 50).map(async ({ item, category }) => {
      const [sizes, itemMaps, image] = await Promise.all([
        ctx.db.query("menuItemSizes").withIndex("by_menuItem", (q) => q.eq("menuItemId", item._id)).take(40),
        ctx.db.query("menuItemAddons").withIndex("by_menuItem", (q) => q.eq("menuItemId", item._id)).take(100),
        item.imageStorageId ? ctx.storage.getUrl(item.imageStorageId) : null,
      ]);
      const addonRows = new Map<string, { name: string; price: number; size_prices: Record<string, number> }>();
      for (const mapping of itemMaps) {
        const addon = await ctx.db.get(mapping.addonId);
        if (!addon) continue;
        const key = String(addon.legacyId);
        const entry = addonRows.get(key) || { name: addon.name, price: money(addon.pricePaise), size_prices: {} };
        if (mapping.sizeId) {
          const size = await ctx.db.get(mapping.sizeId);
          if (size && mapping.priceOverridePaise !== undefined) entry.size_prices[size.name] = money(mapping.priceOverridePaise);
        } else if (mapping.priceOverridePaise !== undefined) entry.price = money(mapping.priceOverridePaise);
        addonRows.set(key, entry);
      }
      return {
        id: item.legacyId,
        name: item.name,
        desc: item.description,
        price: money(item.pricePaise),
        emoji: item.emoji,
        image: image || null,
        tag: item.tag,
        category: category.name,
        category_id: category.legacyId,
        stock_quantity: item.stockQuantity,
        is_available: item.isAvailable,
        in_stock: item.inStock && (item.stockQuantity === null || item.stockQuantity > 0),
        is_special: item.isSpecial,
        sizes: sizes.sort((a, b) => a.displayOrder - b.displayOrder).map((size) => ({
          name: size.name, price: money(size.pricePaise), is_default: size.isDefault, is_available: size.isAvailable,
        })),
        addons: [...addonRows.values()],
      };
    }));
    return { items: rendered, hasMore: all.length > page * 50 };
  },
});

export const listDeliveryPeople = query({
  args: {},
  handler: async (ctx) => {
    const { admin } = await requireAdmin(ctx, ["super_admin", "menu_admin"]);
    const people = await ctx.db.query("deliveryPeople").take(200);
    return people.filter((person) =>
      admin.role === "super_admin" || (person.active && person.passwordHash && person.passwordSalt),
    ).map((person) => ({
      id: person.legacyId || 0,
      name: person.name,
      phone: person.phone,
      active: person.active,
      registered: Boolean(person.passwordHash && person.passwordSalt),
    }));
  },
});

function normalizeDeliveryPhone(value: string) {
  let digits = value.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  return /^\d{10}$/.test(digits) ? digits : null;
}

async function revokeDeliverySessions(
  ctx: MutationCtx,
  deliveryPersonId: Id<"deliveryPeople">,
  now: number,
) {
  const sessions = await ctx.db.query("deliverySessions")
    .withIndex("by_deliveryPerson_active", (q) => q.eq("deliveryPersonId", deliveryPersonId).eq("active", true)).take(1000);
  for (const session of sessions) {
    await ctx.db.patch(session._id, { active: false, revokedAt: now });
  }
}

export const saveDeliveryPerson = mutation({
  args: { id: v.optional(v.number()), name: v.string(), phone: v.string(), password: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { identity, admin } = await requireAdmin(ctx);
    const name = args.name.trim();
    const phone = normalizeDeliveryPhone(args.phone);
    if (!name || name.length > 120 || !phone ||
      (args.password !== undefined && (args.password.length < 12 || args.password.length > 128)) ||
      (!args.id && !args.password)) {
      throw new ConvexError("Enter a name, valid 10-digit mobile number, and a password of at least 12 characters.");
    }
    const existing = args.id === undefined ? null : await ctx.db.query("deliveryPeople")
      .withIndex("by_legacyId", (q) => q.eq("legacyId", args.id!)).unique();
    if (args.id !== undefined && !existing) throw new ConvexError("Delivery person not found.");
    const duplicatePhone = await ctx.db.query("deliveryPeople").withIndex("by_phone", (q) => q.eq("phone", phone)).unique();
    if (duplicatePhone && duplicatePhone._id !== existing?._id) throw new ConvexError("A delivery person with that phone number already exists.");
    const password = args.password ? await hashPassword(args.password) : undefined;
    if (existing) {
      const phoneChanged = existing.phone !== phone;
      await ctx.db.patch(existing._id, {
        name, phone,
        ...(password ? { passwordHash: password.hash, passwordSalt: password.salt } : {}),
      });
      if (phoneChanged || password) await revokeDeliverySessions(ctx, existing._id, Date.now());
    } else {
      await ctx.db.insert("deliveryPeople", {
        legacyId: newLegacyId(), name, phone, active: true, phoneVerified: false,
        passwordHash: password?.hash, passwordSalt: password?.salt, createdAt: Date.now(),
      });
    }
    await ctx.db.insert("auditLogs", {
      actorSubject: identity.subject, actorRole: admin.role,
      action: existing ? "delivery-person.update" : "delivery-person.create",
      resourceType: "deliveryPerson", outcome: "success", createdAt: Date.now(),
    });
    return { ok: true };
  },
});

export const toggleDeliveryPerson = mutation({
  args: { id: v.number() },
  handler: async (ctx, args) => {
    const { identity, admin } = await requireAdmin(ctx);
    const person = await ctx.db.query("deliveryPeople").withIndex("by_legacyId", (q) => q.eq("legacyId", args.id)).unique();
    if (!person) throw new ConvexError("Delivery person not found.");
    await ctx.db.patch(person._id, { active: !person.active });
    if (person.active) await revokeDeliverySessions(ctx, person._id, Date.now());
    await ctx.db.insert("auditLogs", {
      actorSubject: identity.subject, actorRole: admin.role, action: "delivery-person.toggle",
      resourceType: "deliveryPerson", outcome: String(!person.active), createdAt: Date.now(),
    });
    return { ok: true, active: !person.active };
  },
});

export const resetDeliveryPassword = mutation({
  args: { id: v.number(), password: v.string() },
  handler: async (ctx, args) => {
    const { identity, admin } = await requireAdmin(ctx);
    if (args.password.length < 12 || args.password.length > 128) {
      throw new ConvexError("Use a password between 12 and 128 characters.");
    }
    const person = await ctx.db.query("deliveryPeople")
      .withIndex("by_legacyId", (q) => q.eq("legacyId", args.id)).unique();
    if (!person) throw new ConvexError("Delivery person not found.");
    const password = await hashPassword(args.password);
    const now = Date.now();
    await ctx.db.patch(person._id, { passwordHash: password.hash, passwordSalt: password.salt });
    await revokeDeliverySessions(ctx, person._id, now);
    await ctx.db.insert("auditLogs", {
      actorSubject: identity.subject, actorRole: admin.role, action: "delivery-person.password.reset",
      resourceType: "deliveryPerson", resourceId: String(args.id), outcome: "success", createdAt: now,
    });
    return { ok: true };
  },
});

export const deleteDeliveryPerson = mutation({
  args: { id: v.number() },
  handler: async (ctx, args) => {
    const { identity, admin } = await requireAdmin(ctx);
    const person = await ctx.db.query("deliveryPeople").withIndex("by_legacyId", (q) => q.eq("legacyId", args.id)).unique();
    if (!person) throw new ConvexError("Delivery person not found.");
    const readyOrder = await ctx.db.query("orders").withIndex("by_deliveryPerson_status", (q) =>
      q.eq("deliveryPersonId", person._id).eq("status", "ready"),
    ).first();
    if (readyOrder) throw new ConvexError("Reassign this partner's ready orders before removing them.");
    const assigned = await ctx.db.query("orders").withIndex("by_deliveryPerson_status", (q) => q.eq("deliveryPersonId", person._id)).take(1001);
    if (assigned.length > 1000) throw new ConvexError("This partner has many historical orders. Deactivate the roster entry instead of removing it.");
    for (const order of assigned) await ctx.db.patch(order._id, { deliveryPersonId: undefined });
    await revokeDeliverySessions(ctx, person._id, Date.now());
    await ctx.db.delete(person._id);
    await ctx.db.insert("auditLogs", {
      actorSubject: identity.subject, actorRole: admin.role, action: "delivery-person.delete",
      resourceType: "deliveryPerson", outcome: "success", createdAt: Date.now(),
    });
    return { ok: true };
  },
});

export const assignDeliveryPerson = mutation({
  args: { orderId: v.number(), deliveryPersonId: v.number() },
  handler: async (ctx, args) => {
    const { identity, admin } = await requireAdmin(ctx, ["super_admin", "menu_admin"]);
    const order = await ctx.db.query("orders").withIndex("by_legacyId", (q) => q.eq("legacyId", args.orderId)).unique();
    const person = await ctx.db.query("deliveryPeople").withIndex("by_legacyId", (q) => q.eq("legacyId", args.deliveryPersonId)).unique();
    if (!order || !person) throw new ConvexError("Order or delivery person not found.");
    if (order.channel === "whatsapp") throw new ConvexError("Payment verification is not configured for this order.");
    if (order.channel === "online" && !["paid", "partially_refunded"].includes(order.paymentStatus)) throw new ConvexError("Payment must be verified before assigning this order.");
    if (order.status !== "ready") throw new ConvexError("Only ready orders can be assigned.");
    if (!person.active) throw new ConvexError("Select an active delivery person.");
    if (!person.passwordHash || !person.passwordSalt) throw new ConvexError("Set a delivery password before assigning this account.");
    await ctx.db.patch(order._id, { deliveryPersonId: person._id, updatedAt: Date.now() });
    await ctx.db.insert("auditLogs", {
      actorSubject: identity.subject, actorRole: admin.role, action: "order.delivery.assign",
      resourceType: "order", resourceId: order.orderNumber, outcome: person.name, createdAt: Date.now(),
    });
    return { ok: true };
  },
});

export const listAddons = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx, ["super_admin", "menu_admin"]);
    const addons = await ctx.db.query("addons").withIndex("by_available_order").take(200);
    const sorted = [...addons].sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));
    return Promise.all(sorted.map(async (addon) => {
      const [itemMaps, categoryMaps] = await Promise.all([
        ctx.db.query("menuItemAddons").withIndex("by_addon", (q) => q.eq("addonId", addon._id)).take(500),
        ctx.db.query("categoryAddons").withIndex("by_addon", (q) => q.eq("addonId", addon._id)).take(100),
      ]);
      const itemIds = await Promise.all(itemMaps.map(async (mapping) => (await ctx.db.get(mapping.menuItemId))?.legacyId));
      const categoryIds = await Promise.all(categoryMaps.map(async (mapping) => (await ctx.db.get(mapping.categoryId))?.legacyId));
      return {
        id: addon.legacyId,
        name: addon.name,
        price: money(addon.pricePaise),
        is_available: addon.isAvailable,
        display_order: addon.displayOrder,
        item_ids: itemIds.filter((id): id is number => typeof id === "number"),
        category_ids: categoryIds.filter((id): id is number => typeof id === "number"),
      };
    }));
  },
});

const adminSize = v.object({ name: v.string(), pricePaise: v.number(), isDefault: v.boolean(), isAvailable: v.boolean() });
const adminAddon = v.object({ name: v.string(), pricePaise: v.number(), sizePrices: v.record(v.string(), v.number()) });

export const saveMenuItem = mutation({
  args: {
    itemId: v.optional(v.number()),
    name: v.string(),
    description: v.string(),
    pricePaise: v.number(),
    category: v.string(),
    tag: v.string(),
    emoji: v.string(),
    in_stock: v.boolean(),
    is_special: v.boolean(),
    stock_quantity: v.union(v.number(), v.null()),
    sizes: v.array(adminSize),
    addons: v.array(adminAddon),
    imageStorageId: v.optional(v.id("_storage")),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, ["super_admin", "menu_admin"]);
    const name = args.name.trim();
    const categoryName = args.category.trim();
    if (!name || name.length > 120 || !categoryName || categoryName.length > 80 || args.description.length > 300 ||
      args.tag.length > 40 || !Number.isSafeInteger(args.pricePaise) || args.pricePaise < 0 ||
      (args.stock_quantity !== null && (!Number.isSafeInteger(args.stock_quantity) || args.stock_quantity < 0)) ||
      args.sizes.length > 20 || args.addons.length > 20) {
      throw new ConvexError("Check the menu item details and try again.");
    }
    if (args.sizes.some((size) => !size.name.trim() || size.name.length > 60 || !Number.isSafeInteger(size.pricePaise) || size.pricePaise < 0) ||
      args.sizes.filter((size) => size.isDefault).length > 1) throw new ConvexError("Each size needs a name and non-negative price; choose at most one default size.");
    const category = await ctx.db.query("categories").withIndex("by_name", (q) => q.eq("name", categoryName)).unique();
    const categoryId = category?._id ?? await ctx.db.insert("categories", {
      legacyId: newLegacyId(), name: categoryName, sortOrder: (await ctx.db.query("categories").take(100)).length,
    });
    let item = args.itemId === undefined ? null : await ctx.db.query("menuItems")
      .withIndex("by_legacyId", (q) => q.eq("legacyId", args.itemId!)).unique();
    if (args.itemId !== undefined && !item) throw new ConvexError("Menu item not found.");
    const stock = args.stock_quantity;
    const isInStock = args.in_stock && (stock === null || stock > 0);
    if (args.imageStorageId) {
      const metadata = await ctx.storage.getMetadata(args.imageStorageId);
      if (!metadata || metadata.size > 2 * 1024 * 1024 || !["image/jpeg", "image/png"].includes(metadata.contentType || "")) {
        throw new ConvexError("Upload a PNG or JPG menu photo up to 2 MB.");
      }
    }
    const fields = {
      name, description: args.description.trim(), pricePaise: args.pricePaise,
      emoji: args.emoji.slice(0, 10), tag: args.tag.trim(), stockQuantity: stock,
      inStock: isInStock, isSpecial: args.is_special, categoryId,
      ...(args.imageStorageId ? { imageStorageId: args.imageStorageId } : {}),
    };
    if (item) {
      await ctx.db.patch(item._id, fields);
    } else {
      const itemId = await ctx.db.insert("menuItems", {
        legacyId: newLegacyId(), ...fields, isAvailable: true, createdAt: Date.now(),
      });
      item = await ctx.db.get(itemId);
    }
    if (!item) throw new ConvexError("Could not save this menu item.");
    const oldMappings = await ctx.db.query("menuItemAddons").withIndex("by_menuItem", (q) => q.eq("menuItemId", item!._id)).take(200);
    for (const mapping of oldMappings) await ctx.db.delete(mapping._id);
    const oldSizes = await ctx.db.query("menuItemSizes").withIndex("by_menuItem", (q) => q.eq("menuItemId", item!._id)).take(40);
    for (const size of oldSizes) await ctx.db.delete(size._id);
    const sizesByName = new Map<string, Id<"menuItemSizes">>();
    for (let index = 0; index < args.sizes.length; index++) {
      const size = args.sizes[index];
      const sizeId = await ctx.db.insert("menuItemSizes", {
        legacyId: newLegacyId(), menuItemId: item._id, name: size.name.trim().slice(0, 60),
        pricePaise: size.pricePaise, isDefault: size.isDefault || (!args.sizes.some((row) => row.isDefault) && index === 0),
        displayOrder: index, isAvailable: size.isAvailable,
      });
      sizesByName.set(size.name.trim(), sizeId);
    }
    for (const row of args.addons) {
      const addonName = row.name.trim();
      if (!addonName || addonName.length > 80 || !Number.isSafeInteger(row.pricePaise) || row.pricePaise < 0) continue;
      let addon = await ctx.db.query("addons").withIndex("by_name", (q) => q.eq("name", addonName)).unique();
      if (!addon) {
        const addonId = await ctx.db.insert("addons", {
          legacyId: newLegacyId(), name: addonName, pricePaise: row.pricePaise, isAvailable: true,
          displayOrder: (await ctx.db.query("addons").take(100)).length,
        });
        addon = await ctx.db.get(addonId);
      }
      if (!addon) continue;
      const sizePrices = Object.entries(row.sizePrices || {});
      if (sizePrices.length) {
        for (const [sizeName, pricePaise] of sizePrices) {
          const sizeId = sizesByName.get(sizeName);
          if (sizeId && Number.isSafeInteger(pricePaise) && pricePaise >= 0) {
            await ctx.db.insert("menuItemAddons", { menuItemId: item._id, addonId: addon._id, sizeId, priceOverridePaise: pricePaise });
          }
        }
      } else {
        await ctx.db.insert("menuItemAddons", { menuItemId: item._id, addonId: addon._id, priceOverridePaise: row.pricePaise });
      }
    }
    return { ok: true, id: item.legacyId };
  },
});

export const setMenuFlag = mutation({
  args: { id: v.number(), flag: v.union(v.literal("availability"), v.literal("stock"), v.literal("special")) },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, ["super_admin", "menu_admin"]);
    const item = await ctx.db.query("menuItems").withIndex("by_legacyId", (q) => q.eq("legacyId", args.id)).unique();
    if (!item) throw new ConvexError("Menu item not found.");
    if (args.flag === "availability") await ctx.db.patch(item._id, { isAvailable: !item.isAvailable });
    if (args.flag === "special") await ctx.db.patch(item._id, { isSpecial: !item.isSpecial });
    if (args.flag === "stock") {
      if (!item.inStock && item.stockQuantity === 0) throw new ConvexError("Set a positive stock quantity before marking this item in stock.");
      await ctx.db.patch(item._id, { inStock: !item.inStock });
    }
    return { ok: true };
  },
});

export const deleteMenuItem = mutation({
  args: { id: v.number() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, ["super_admin", "menu_admin"]);
    const item = await ctx.db.query("menuItems").withIndex("by_legacyId", (q) => q.eq("legacyId", args.id)).unique();
    if (!item) throw new ConvexError("Menu item not found.");
    const [mappings, sizes, orderLines] = await Promise.all([
      ctx.db.query("menuItemAddons").withIndex("by_menuItem", (q) => q.eq("menuItemId", item._id)).take(200),
      ctx.db.query("menuItemSizes").withIndex("by_menuItem", (q) => q.eq("menuItemId", item._id)).take(40),
      ctx.db.query("orderItems").withIndex("by_menuItem", (q) => q.eq("menuItemId", item._id)).take(1000),
    ]);
    for (const row of mappings) await ctx.db.delete(row._id);
    for (const size of sizes) await ctx.db.delete(size._id);
    for (const orderItem of orderLines) await ctx.db.patch(orderItem._id, { menuItemId: undefined });
    await ctx.db.delete(item._id);
    return { ok: true };
  },
});

export const saveAddon = mutation({
  args: {
    addonId: v.optional(v.number()), name: v.string(), pricePaise: v.number(), isAvailable: v.boolean(),
    itemIds: v.array(v.number()), categoryIds: v.array(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, ["super_admin", "menu_admin"]);
    const name = args.name.trim();
    if (!name || name.length > 80 || !Number.isSafeInteger(args.pricePaise) || args.pricePaise < 0 || args.itemIds.length > 500 || args.categoryIds.length > 100) {
      throw new ConvexError("Enter a valid add-on name and price.");
    }
    let addon = args.addonId === undefined ? null : await ctx.db.query("addons")
      .withIndex("by_legacyId", (q) => q.eq("legacyId", args.addonId!)).unique();
    const duplicate = await ctx.db.query("addons").withIndex("by_name", (q) => q.eq("name", name)).unique();
    if (duplicate && duplicate._id !== addon?._id) throw new ConvexError("An add-on with that name already exists.");
    if (addon) await ctx.db.patch(addon._id, { name, pricePaise: args.pricePaise, isAvailable: args.isAvailable });
    else {
      const id = await ctx.db.insert("addons", {
        legacyId: newLegacyId(), name, pricePaise: args.pricePaise, isAvailable: args.isAvailable,
        displayOrder: (await ctx.db.query("addons").take(100)).length,
      });
      addon = await ctx.db.get(id);
    }
    if (!addon) throw new ConvexError("Could not save the add-on.");
    const [oldItems, oldCategories] = await Promise.all([
      ctx.db.query("menuItemAddons").withIndex("by_addon", (q) => q.eq("addonId", addon!._id)).take(500),
      ctx.db.query("categoryAddons").withIndex("by_addon", (q) => q.eq("addonId", addon!._id)).take(100),
    ]);
    for (const row of oldItems) await ctx.db.delete(row._id);
    for (const row of oldCategories) await ctx.db.delete(row._id);
    for (const legacyId of new Set(args.itemIds)) {
      const item = await ctx.db.query("menuItems").withIndex("by_legacyId", (q) => q.eq("legacyId", legacyId)).unique();
      if (item) await ctx.db.insert("menuItemAddons", { menuItemId: item._id, addonId: addon._id, priceOverridePaise: args.pricePaise });
    }
    for (const legacyId of new Set(args.categoryIds)) {
      const category = await ctx.db.query("categories").withIndex("by_legacyId", (q) => q.eq("legacyId", legacyId)).unique();
      if (category) await ctx.db.insert("categoryAddons", { categoryId: category._id, addonId: addon._id, priceOverridePaise: args.pricePaise });
    }
    return { ok: true, id: addon.legacyId };
  },
});

export const deleteAddon = mutation({
  args: { id: v.number() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, ["super_admin", "menu_admin"]);
    const addon = await ctx.db.query("addons").withIndex("by_legacyId", (q) => q.eq("legacyId", args.id)).unique();
    if (!addon) throw new ConvexError("Add-on not found.");
    const [itemMaps, categoryMaps] = await Promise.all([
      ctx.db.query("menuItemAddons").withIndex("by_addon", (q) => q.eq("addonId", addon._id)).take(500),
      ctx.db.query("categoryAddons").withIndex("by_addon", (q) => q.eq("addonId", addon._id)).take(100),
    ]);
    for (const row of itemMaps) await ctx.db.delete(row._id);
    for (const row of categoryMaps) await ctx.db.delete(row._id);
    await ctx.db.patch(addon._id, { isAvailable: false });
    return { ok: true };
  },
});

export const updateOrderStatus = mutation({
  args: { id: v.number(), status: orderStatus, quote_total: v.optional(v.number()), cod_collected: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const { identity, admin } = await requireAdmin(ctx, ["super_admin", "menu_admin"]);
    const order = await ctx.db.query("orders").withIndex("by_legacyId", (q) => q.eq("legacyId", args.id)).unique();
    if (!order) throw new ConvexError("Order not found.");
    const current = order.status;
    const allowed: Record<string, string[]> = {
      pending: ["accepted", "preparing", "rejected"],
      accepted: ["preparing"],
      preparing: ["ready"],
      ready: ["delivered"],
      delivered: [],
      rejected: [],
    };
    if (!allowed[current]?.includes(args.status)) throw new ConvexError("That order status change is not allowed.");
    if (order.customCakeDescription && current === "pending" && args.status === "accepted") {
      if (!Number.isSafeInteger(args.quote_total) || !args.quote_total || args.quote_total < 1 || args.quote_total > 1_000_000) {
        throw new ConvexError("Enter a cake quote between ₹1 and ₹1,000,000.");
      }
      const quotePaise = args.quote_total * 100;
      const updatedAt = Date.now();
      const line = await ctx.db.query("orderItems").withIndex("by_order", (q) => q.eq("orderId", order._id)).first();
      if (line) await ctx.db.patch(line._id, { pricePaise: quotePaise });
      await ctx.db.patch(order._id, {
        status: "accepted", quotePaise, subtotalPaise: quotePaise, totalPaise: quotePaise,
        deliveryFeePaise: 0, taxPaise: 0, discountPaise: 0,
        paymentStatus: order.channel === "online" ? "pending" : "not_required",
        updatedAt,
      });
      await updateOrderStats(ctx, order, { ...order, status: "accepted", totalPaise: quotePaise, updatedAt });
      await ctx.db.insert("auditLogs", {
        actorSubject: identity.subject, actorRole: admin.role, action: "cake.quote.create",
        resourceType: "order", resourceId: order.orderNumber, outcome: "accepted", createdAt: Date.now(),
      });
      return { ok: true };
    }
    if (args.status === "preparing" && order.channel === "online" && !["paid", "partially_refunded"].includes(order.paymentStatus)) {
      throw new ConvexError("Confirm online payment before preparing the order.");
    }
    if (args.status === "rejected" && ["paid", "partially_refunded", "refunded"].includes(order.paymentStatus)) {
      throw new ConvexError("Paid orders need the bakery's refund workflow before rejection.");
    }
    if (args.status === "delivered" && order.channel === "cod" && args.cod_collected !== true) {
      throw new ConvexError("Confirm that the COD payment was collected.");
    }
    const updatedAt = Date.now();
    const patch: { status: Doc<"orders">["status"]; updatedAt: number; activeCustomerKey?: string; deliveredAt?: number } = {
      status: args.status, updatedAt,
    };
    if (["delivered", "rejected"].includes(args.status)) patch.activeCustomerKey = undefined;
    if (args.status === "delivered") patch.deliveredAt = Date.now();
    if (args.status === "delivered") await ctx.db.patch(order._id, { codCollected: order.channel === "cod" });
    await ctx.db.patch(order._id, patch);
    await updateOrderStats(ctx, order, { ...order, ...patch });
    if (args.status === "rejected") {
      const lines = await ctx.db.query("orderItems").withIndex("by_order", (q) => q.eq("orderId", order._id)).take(50);
      const quantities = new Map<Id<"menuItems">, number>();
      for (const line of lines) {
        if (line.menuItemId) quantities.set(line.menuItemId, (quantities.get(line.menuItemId) || 0) + line.quantity);
      }
      for (const [id, quantity] of quantities) {
        const item = await ctx.db.get(id);
        if (item && item.stockQuantity !== null) await ctx.db.patch(item._id, { stockQuantity: item.stockQuantity + quantity, inStock: true });
      }
    }
    await ctx.db.insert("auditLogs", {
      actorSubject: identity.subject,
      actorRole: admin.role,
      action: "order.status.update",
      resourceType: "order",
      resourceId: order.orderNumber,
      outcome: `${current}->${args.status}`,
      createdAt: Date.now(),
    });
    return { ok: true };
  },
});

type SeedAddon = { legacyId: number; name: string; pricePaise: number; displayOrder: number; sizePrices: Record<string, number> };
type SeedSize = { legacyId: number; name: string; pricePaise: number; isDefault: boolean; displayOrder: number };
type SeedItem = { legacyId: number; name: string; description: string; pricePaise: number; emoji: string; tag: string; sizes: SeedSize[]; addons: SeedAddon[] };
type SeedCategory = { legacyId: number; name: string; sortOrder: number; items: SeedItem[] };
type CatalogSeed = {
  categories: SeedCategory[];
  team: Array<{ name: string; role: string; avatarEmoji: string; sortOrder: number }>;
  siteContent: Record<string, string>;
  coupons: Array<{ code: string; description: string; discountType: "percent" | "flat"; value: number }>;
};

export const seedCatalog = mutation({
  args: {
    payload: v.object({
      categories: v.array(v.any()), team: v.array(v.any()), siteContent: v.any(), coupons: v.array(v.any()),
    }),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, ["super_admin", "menu_admin"]);
    const existing = await ctx.db.query("menuItems").take(1);
    if (existing.length) return { ok: true, alreadySeeded: true };
    const payload = args.payload as CatalogSeed;
    if (!Array.isArray(payload.categories) || payload.categories.length > 100 ||
      !payload.siteContent || typeof payload.siteContent !== "object" || payload.coupons.length > 20) {
      throw new ConvexError("The public catalog seed is invalid.");
    }
    const now = Date.now();
    const addonDocs = new Map<number, Doc<"addons">["_id"]>();
    for (const categoryRow of payload.categories) {
      const category = await ctx.db.insert("categories", {
        legacyId: Number(categoryRow.legacyId),
        name: String(categoryRow.name).slice(0, 80),
        sortOrder: Math.max(0, Math.floor(categoryRow.sortOrder)),
      });
      for (const row of categoryRow.items.slice(0, 200)) {
        const item = await ctx.db.insert("menuItems", {
          legacyId: Number(row.legacyId),
          name: String(row.name).slice(0, 120),
          description: String(row.description || "").slice(0, 300),
          pricePaise: Math.max(0, Math.floor(row.pricePaise)),
          emoji: String(row.emoji || "🥘").slice(0, 10),
          tag: String(row.tag || "").slice(0, 40),
          stockQuantity: null,
          isAvailable: true,
          inStock: true,
          isSpecial: false,
          categoryId: category,
          createdAt: now,
        });
        const sizeIds = new Map<number, Doc<"menuItemSizes">["_id"]>();
        for (const size of row.sizes.slice(0, 40)) {
          const id = await ctx.db.insert("menuItemSizes", {
            legacyId: Number(size.legacyId), menuItemId: item,
            name: String(size.name).slice(0, 60), pricePaise: Math.max(0, Math.floor(size.pricePaise)),
            isDefault: Boolean(size.isDefault), displayOrder: Math.max(0, Math.floor(size.displayOrder)), isAvailable: true,
          });
          sizeIds.set(Number(size.legacyId), id);
        }
        for (const addon of row.addons.slice(0, 40)) {
          const legacyAddonId = Number(addon.legacyId);
          let addonId = addonDocs.get(legacyAddonId);
          if (!addonId) {
            addonId = await ctx.db.insert("addons", {
              legacyId: legacyAddonId, name: String(addon.name).slice(0, 80),
              pricePaise: Math.max(0, Math.floor(addon.pricePaise)), isAvailable: true,
              displayOrder: Math.max(0, Math.floor(addon.displayOrder)),
            });
            addonDocs.set(legacyAddonId, addonId);
          }
          const sizePrices = addon.sizePrices || {};
          const mappedSizes = Object.entries(sizePrices);
          if (mappedSizes.length) {
            for (const [sizeLegacyId, price] of mappedSizes) {
              const sizeId = sizeIds.get(Number(sizeLegacyId));
              if (!sizeId) continue;
              await ctx.db.insert("menuItemAddons", {
                menuItemId: item, addonId, sizeId, priceOverridePaise: Math.max(0, Math.floor(Number(price))),
              });
            }
          } else {
            await ctx.db.insert("menuItemAddons", { menuItemId: item, addonId, priceOverridePaise: Math.max(0, Math.floor(addon.pricePaise)) });
          }
        }
      }
    }
    for (const person of payload.team.slice(0, 100)) {
      await ctx.db.insert("teamMembers", {
        legacyId: newLegacyId(),
        name: String(person.name).slice(0, 120), role: String(person.role || "").slice(0, 120),
        avatarEmoji: String(person.avatarEmoji || "👤").slice(0, 10), sortOrder: Math.max(0, Math.floor(person.sortOrder)), published: true,
      });
    }
    for (const [key, value] of Object.entries(payload.siteContent).slice(0, 200)) {
      await ctx.db.insert("siteContent", { key: key.slice(0, 100), value: String(value).slice(0, 10000), updatedAt: now });
    }
    for (const row of payload.coupons) {
      if (!/^[A-Z0-9_-]{2,30}$/.test(row.code) || !["percent", "flat"].includes(row.discountType) || !Number.isSafeInteger(row.value) || row.value < 1) continue;
      const exists = await ctx.db.query("coupons").withIndex("by_code", (q) => q.eq("code", row.code)).unique();
      if (!exists) await ctx.db.insert("coupons", {
        legacyId: newLegacyId(),
        code: row.code, description: String(row.description || "").slice(0, 200),
        discountType: row.discountType, value: row.value, uses: 0, active: true,
      });
    }
    return { ok: true, categories: payload.categories.length };
  },
});

function constantTimeEqual(left: string, right: string) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
}

export const finishAdminBootstrap = internalMutation({
  args: { authSubject: v.string(), username: v.string(), email: v.string() },
  handler: async (ctx, args) => {
    const [admins, assignments] = await Promise.all([
      ctx.db.query("admins").take(1),
      ctx.db.query("adminRoleAssignments").take(1),
    ]);
    if (admins.length || assignments.length) throw new ConvexError("An administrator is already configured.");
    const now = Date.now();
    await ctx.db.insert("admins", {
      authSubject: args.authSubject,
      username: args.username.slice(0, 80),
      role: "super_admin",
      active: true,
      createdAt: now,
    });
    await ctx.db.insert("adminRoleAssignments", {
      email: args.email, authSubject: args.authSubject, role: "super_admin", active: true,
      createdAt: now, updatedAt: now,
    });
    return { ok: true };
  },
});

export const bootstrapMyAdmin = action({
  args: { bootstrapToken: v.string() },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity?.subject) throw new ConvexError("Sign in before enabling administrator access.");
    const expected = process.env.INITIAL_ADMIN_SETUP_TOKEN || "";
    if (!expected || !constantTimeEqual(expected, args.bootstrapToken)) throw new ConvexError("The one-time administrator setup token is invalid.");
    const claims = identity as typeof identity & { email?: string };
    const email = claims.email?.trim().toLowerCase() || "";
    const allowedEmail = process.env.INITIAL_ADMIN_EMAIL?.trim().toLowerCase() || "";
    if (!email || !allowedEmail || email !== allowedEmail) {
      throw new ConvexError("This Clerk account is not authorized for the initial administrator setup.");
    }
    await ctx.runMutation(internal.admin.finishAdminBootstrap, {
      authSubject: identity.subject,
      username: (identity.name || identity.subject).slice(0, 80),
      email,
    });
    return { ok: true };
  },
});

function normalizeAdminEmail(value: string) {
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

export const resolveMyAdmin = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await requireIdentity(ctx);
    const bySubject = await ctx.db.query("adminRoleAssignments")
      .withIndex("by_authSubject", (q) => q.eq("authSubject", identity.subject)).unique();
    if (bySubject) {
      if (!bySubject.active) throw new ConvexError("Administrator access is unavailable.");
      return { role: bySubject.role, email: bySubject.email };
    }

    const email = normalizeAdminEmail((identity as typeof identity & { email?: string }).email || "");
    const assignment = email
      ? await ctx.db.query("adminRoleAssignments").withIndex("by_email", (q) => q.eq("email", email)).unique()
      : null;
    if (assignment) {
      if (!assignment.active || (assignment.authSubject && assignment.authSubject !== identity.subject)) {
        throw new ConvexError("Administrator access is unavailable.");
      }
      await ctx.db.patch(assignment._id, { authSubject: identity.subject, updatedAt: Date.now() });
      return { role: assignment.role, email: assignment.email };
    }

    const legacy = await ctx.db.query("admins")
      .withIndex("by_authSubject", (q) => q.eq("authSubject", identity.subject)).unique();
    if (!legacy?.active) throw new ConvexError("Administrator access is unavailable.");
    if (email) {
      const now = Date.now();
      await ctx.db.insert("adminRoleAssignments", {
        email, authSubject: identity.subject, role: legacy.role, active: true, createdAt: now, updatedAt: now,
      });
    }
    return { role: legacy.role, email: email || "" };
  },
});

export const listAdminAssignments = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const rows = await ctx.db.query("adminRoleAssignments").take(500);
    return rows.sort((a, b) => a.email.localeCompare(b.email)).map((row) => ({
      email: row.email,
      role: row.role === "menu_admin" ? "admin" : row.role,
      active: row.active,
      hasClerkUser: Boolean(row.authSubject),
    }));
  },
});

export const assignAdminRole = mutation({
  args: { email: v.string(), role: v.union(v.literal("super_admin"), v.literal("admin")) },
  handler: async (ctx, args) => {
    const { identity, admin } = await requireAdmin(ctx);
    const email = normalizeAdminEmail(args.email);
    if (!email) throw new ConvexError("Enter a valid email address.");
    const existing = await ctx.db.query("adminRoleAssignments")
      .withIndex("by_email", (q) => q.eq("email", email)).unique();
    const role = args.role === "admin" ? "menu_admin" : "super_admin";
    if (existing?.role === "super_admin" && role !== "super_admin" && existing.active) {
      const activeSupers = (await ctx.db.query("adminRoleAssignments").take(500))
        .filter((row) => row.active && row.role === "super_admin");
      const legacySupers = (await ctx.db.query("admins").take(500))
        .filter((row) => row.active && row.role === "super_admin" && row.authSubject !== existing.authSubject);
      if (activeSupers.length + legacySupers.length <= 1) {
        throw new ConvexError("At least one active Super Admin must remain.");
      }
    }
    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, { role, active: true, updatedAt: now });
    } else {
      await ctx.db.insert("adminRoleAssignments", { email, role, active: true, createdAt: now, updatedAt: now });
    }
    await ctx.db.insert("auditLogs", {
      actorSubject: identity.subject, actorRole: admin.role, action: "admin.role.assign",
      resourceType: "admin", resourceId: email, outcome: args.role, createdAt: now,
    });
    return { ok: true };
  },
});

export const setAdminActive = mutation({
  args: { email: v.string(), active: v.boolean() },
  handler: async (ctx, args) => {
    const { identity, admin } = await requireAdmin(ctx);
    const email = normalizeAdminEmail(args.email);
    if (!email) throw new ConvexError("Enter a valid email address.");
    const assignment = await ctx.db.query("adminRoleAssignments")
      .withIndex("by_email", (q) => q.eq("email", email)).unique();
    if (!assignment) throw new ConvexError("Administrator account not found.");
    if (!args.active && assignment.active && assignment.role === "super_admin") {
      const activeSupers = (await ctx.db.query("adminRoleAssignments").take(500))
        .filter((row) => row.active && row.role === "super_admin");
      const legacySupers = (await ctx.db.query("admins").take(500))
        .filter((row) => row.active && row.role === "super_admin" && row.authSubject !== assignment.authSubject);
      if (activeSupers.length + legacySupers.length <= 1) {
        throw new ConvexError("At least one active Super Admin must remain.");
      }
    }
    const now = Date.now();
    await ctx.db.patch(assignment._id, { active: args.active, updatedAt: now });
    await ctx.db.insert("auditLogs", {
      actorSubject: identity.subject, actorRole: admin.role, action: "admin.account.toggle",
      resourceType: "admin", resourceId: email, outcome: String(args.active), createdAt: now,
    });
    return { ok: true };
  },
});

export const listCoupons = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const rows = await ctx.db.query("coupons").withIndex("by_code").take(200);
    return rows.sort((a, b) => b._creationTime - a._creationTime).map((coupon) => ({
      id: coupon.legacyId,
      code: coupon.code,
      description: coupon.description,
      discount_type: coupon.discountType,
      value: coupon.value,
      uses: coupon.uses,
      max_uses: coupon.maxUses || null,
      expires_at: coupon.expiresAt ? new Date(coupon.expiresAt).toLocaleDateString("en-IN", { dateStyle: "medium" }) : null,
      active: coupon.active,
      is_valid: coupon.active && (!coupon.expiresAt || coupon.expiresAt >= Date.now()) && (coupon.maxUses === undefined || coupon.uses < coupon.maxUses),
    }));
  },
});

export const saveCoupon = mutation({
  args: {
    code: v.string(), description: v.string(), discount_type: v.union(v.literal("percent"), v.literal("flat")),
    value: v.number(), expires_at: v.optional(v.union(v.string(), v.null())), max_uses: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { identity, admin } = await requireAdmin(ctx);
    const code = args.code.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{2,30}$/.test(code) || !Number.isSafeInteger(args.value) || args.value < 1 ||
      (args.discount_type === "percent" && args.value > 100) ||
      (args.max_uses !== undefined && (!Number.isSafeInteger(args.max_uses) || args.max_uses < 1))) {
      throw new ConvexError("Enter a valid coupon code and discount.");
    }
    const exists = await ctx.db.query("coupons").withIndex("by_code", (q) => q.eq("code", code)).unique();
    if (exists) throw new ConvexError("A coupon with that code already exists.");
    let expiresAt: number | undefined;
    if (typeof args.expires_at === "string" && args.expires_at) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(args.expires_at)) throw new ConvexError("Expiry date must use YYYY-MM-DD format.");
      const parsed = new Date(`${args.expires_at}T23:59:59.999Z`);
      if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== args.expires_at) throw new ConvexError("Expiry date is invalid.");
      expiresAt = parsed.getTime();
    }
    const now = Date.now();
    const id = await ctx.db.insert("coupons", {
      legacyId: newLegacyId(), code, description: args.description.trim().slice(0, 200),
      discountType: args.discount_type, value: args.value, maxUses: args.max_uses, uses: 0, expiresAt, active: true,
    });
    await ctx.db.insert("auditLogs", {
      actorSubject: identity.subject, actorRole: admin.role, action: "coupon.create", resourceType: "coupon",
      resourceId: code, outcome: "success", createdAt: now,
    });
    return { ok: true, id: (await ctx.db.get(id))?.legacyId };
  },
});

export const toggleCoupon = mutation({
  args: { id: v.number() },
  handler: async (ctx, args) => {
    const { identity, admin } = await requireAdmin(ctx);
    const coupon = await ctx.db.query("coupons").withIndex("by_legacyId", (q) => q.eq("legacyId", args.id)).unique();
    if (!coupon) throw new ConvexError("Coupon not found.");
    await ctx.db.patch(coupon._id, { active: !coupon.active });
    await ctx.db.insert("auditLogs", {
      actorSubject: identity.subject, actorRole: admin.role, action: "coupon.toggle", resourceType: "coupon",
      resourceId: coupon.code, outcome: String(!coupon.active), createdAt: Date.now(),
    });
    return { ok: true };
  },
});

export const deleteCoupon = mutation({
  args: { id: v.number() },
  handler: async (ctx, args) => {
    const { identity, admin } = await requireAdmin(ctx);
    const coupon = await ctx.db.query("coupons").withIndex("by_legacyId", (q) => q.eq("legacyId", args.id)).unique();
    if (!coupon) throw new ConvexError("Coupon not found.");
    const redemptions = await ctx.db.query("couponRedemptions").withIndex("by_coupon", (q) => q.eq("couponId", coupon._id)).take(1000);
    for (const redemption of redemptions) await ctx.db.delete(redemption._id);
    await ctx.db.delete(coupon._id);
    await ctx.db.insert("auditLogs", {
      actorSubject: identity.subject, actorRole: admin.role, action: "coupon.delete", resourceType: "coupon",
      resourceId: coupon.code, outcome: "success", createdAt: Date.now(),
    });
    return { ok: true };
  },
});

export const saveContent = mutation({
  args: { values: v.record(v.string(), v.string()) },
  handler: async (ctx, args) => {
    const { identity, admin } = await requireAdmin(ctx);
    const entries = Object.entries(args.values);
    if (entries.length > 100 || entries.some(([key, value]) => !key || key.length > 100 || value.length > 10000)) {
      throw new ConvexError("Site content is too large.");
    }
    const now = Date.now();
    for (const [key, value] of entries) {
      const existing = await ctx.db.query("siteContent").withIndex("by_key", (q) => q.eq("key", key)).unique();
      if (existing) await ctx.db.patch(existing._id, { value, updatedAt: now });
      else await ctx.db.insert("siteContent", { key, value, updatedAt: now });
    }
    await ctx.db.insert("auditLogs", {
      actorSubject: identity.subject, actorRole: admin.role, action: "site.content.update", resourceType: "siteContent",
      outcome: `${entries.length}_keys`, createdAt: now,
    });
    return { ok: true };
  },
});

export const listTeam = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const rows = await ctx.db.query("teamMembers").withIndex("by_sortOrder").take(100);
    return Promise.all(rows.map(async (member) => ({
      id: member.legacyId,
      name: member.name,
      role: member.role,
      avatar: member.avatarEmoji,
      photo: member.photoStorageId ? await ctx.storage.getUrl(member.photoStorageId) : null,
    })));
  },
});

export const saveTeamMember = mutation({
  args: { id: v.optional(v.number()), name: v.string(), role: v.string(), avatar: v.string(), photoStorageId: v.optional(v.id("_storage")) },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const name = args.name.trim();
    if (!name || name.length > 120 || args.role.length > 120) throw new ConvexError("Enter a valid team member name and role.");
    let existing = args.id === undefined ? null : await ctx.db.query("teamMembers")
      .withIndex("by_legacyId", (q) => q.eq("legacyId", args.id!)).unique();
    if (args.id !== undefined && !existing) throw new ConvexError("Team member not found.");
    if (args.photoStorageId) {
      const metadata = await ctx.storage.getMetadata(args.photoStorageId);
      if (!metadata || metadata.size > 2 * 1024 * 1024 || !["image/jpeg", "image/png"].includes(metadata.contentType || "")) {
        throw new ConvexError("Upload a PNG or JPG team photo up to 2 MB.");
      }
    }
    if (existing) {
      if (args.photoStorageId && existing.photoStorageId) await ctx.storage.delete(existing.photoStorageId);
      await ctx.db.patch(existing._id, {
        name, role: args.role.trim(), avatarEmoji: args.avatar.slice(0, 10),
        ...(args.photoStorageId ? { photoStorageId: args.photoStorageId } : {}),
      });
    } else {
      const sortOrder = (await ctx.db.query("teamMembers").take(100)).length;
      const id = await ctx.db.insert("teamMembers", {
        legacyId: newLegacyId(), name, role: args.role.trim(), avatarEmoji: args.avatar.slice(0, 10),
        photoStorageId: args.photoStorageId, sortOrder, published: true,
      });
      existing = await ctx.db.get(id);
    }
    return { ok: true, id: existing?.legacyId };
  },
});

export const deleteTeamMember = mutation({
  args: { id: v.number() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const member = await ctx.db.query("teamMembers").withIndex("by_legacyId", (q) => q.eq("legacyId", args.id)).unique();
    if (!member) throw new ConvexError("Team member not found.");
    if (member.photoStorageId) await ctx.storage.delete(member.photoStorageId);
    await ctx.db.delete(member._id);
    return { ok: true };
  },
});
