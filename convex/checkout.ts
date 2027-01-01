import { ConvexError, v } from "convex/values";
import { mutation } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { requireCustomer } from "./authz";
import { updateOrderStats } from "./orderStats";

const cartLine = v.object({
  item_id: v.number(),
  size_id: v.union(v.number(), v.null()),
  addon_ids: v.array(v.number()),
  quantity: v.number(),
});

function validRequestKey(value: string) {
  return /^[A-Za-z0-9._:-]{16,64}$/.test(value);
}

function money(paise: number) {
  return Number((paise / 100).toFixed(2));
}

export const createOrder = mutation({
  args: {
    items: v.array(cartLine),
    channel: v.union(v.literal("online"), v.literal("cod"), v.literal("whatsapp")),
    coupon_code: v.optional(v.string()),
    address_id: v.number(),
    idempotency_key: v.string(),
  },
  handler: async (ctx, args) => {
    const { customer } = await requireCustomer(ctx);
    if (args.channel === "whatsapp") throw new ConvexError("WhatsApp ordering is unavailable. Choose cash on delivery or online payment.");
    if (!validRequestKey(args.idempotency_key)) throw new ConvexError("A valid checkout request key is required.");
    if (!args.items.length || args.items.length > 50) throw new ConvexError("Your cart is empty or contains too many different items.");

    const replay = await ctx.db.query("orders")
      .withIndex("by_idempotencyKey", (q) => q.eq("idempotencyKey", args.idempotency_key))
      .unique();
    if (replay) {
      if (replay.customerId !== customer._id) throw new ConvexError("This checkout request key has already been used.");
      return {
        ok: true,
        order_number: replay.orderNumber,
        subtotal: money(replay.subtotalPaise),
        delivery_fee: money(replay.deliveryFeePaise),
        tax: money(replay.taxPaise),
        discount: money(replay.discountPaise),
        total: money(replay.totalPaise),
      };
    }
    const address = await ctx.db.query("customerAddresses")
      .withIndex("by_legacyId", (q) => q.eq("legacyId", args.address_id))
      .unique();
    if (!address || address.customerId !== customer._id) throw new ConvexError("Please select a delivery address.");

    const orderRows = await ctx.db.query("orders")
      .withIndex("by_customer_createdAt", (q) => q.eq("customerId", customer._id))
      .order("desc")
      .take(100);
    const active = orderRows.find((row) => !["delivered", "rejected"].includes(row.status));
    if (active) throw new ConvexError(`You already have an active order (${active.orderNumber}).`);

    const uniqueItemIds = new Set<number>();
    for (const row of args.items) {
      if (!Number.isSafeInteger(row.item_id) || row.item_id < 1 || !Number.isSafeInteger(row.quantity) || row.quantity < 1 || row.quantity > 20 ||
        (row.size_id !== null && (!Number.isSafeInteger(row.size_id) || row.size_id < 1)) || row.addon_ids.length > 10 ||
        row.addon_ids.some((id) => !Number.isSafeInteger(id) || id < 1) || new Set(row.addon_ids).size !== row.addon_ids.length) {
        throw new ConvexError("Invalid cart item details.");
      }
      if (uniqueItemIds.has(row.item_id) && row.size_id === null && row.addon_ids.length === 0) {
        throw new ConvexError("Duplicate cart lines must have distinct sizes or add-ons.");
      }
      uniqueItemIds.add(row.item_id);
    }

    const itemDocs = new Map<number, Doc<"menuItems">>();
    for (const legacyId of uniqueItemIds) {
      const item = await ctx.db.query("menuItems")
        .withIndex("by_legacyId", (q) => q.eq("legacyId", legacyId))
        .unique();
      if (!item) throw new ConvexError("One or more menu items are no longer available.");
      if (!item.isAvailable || !item.inStock) throw new ConvexError(`${item.name} is currently unavailable.`);
      itemDocs.set(legacyId, item);
    }

    const requestedByItem = new Map<number, number>();
    for (const line of args.items) requestedByItem.set(line.item_id, (requestedByItem.get(line.item_id) || 0) + line.quantity);
    for (const [legacyId, quantity] of requestedByItem) {
      const item = itemDocs.get(legacyId)!;
      if (item.stockQuantity !== null && item.stockQuantity < quantity) throw new ConvexError(`Not enough stock remains for ${item.name}.`);
    }

    const orderLineSnapshots: Array<{
      itemId: Id<"menuItems">;
      name: string;
      pricePaise: number;
      sizeName?: string;
      sizePricePaise?: number;
      emoji: string;
      quantity: number;
      addons: Array<{ name: string; pricePaise: number }>;
    }> = [];
    let subtotalPaise = 0;
    for (const line of args.items) {
      const item = itemDocs.get(line.item_id)!;
      const sizes = await ctx.db.query("menuItemSizes")
        .withIndex("by_menuItem", (q) => q.eq("menuItemId", item._id))
        .take(40);
      const availableSizes = sizes.filter((size) => size.isAvailable);
      let size = null as (typeof availableSizes)[number] | null;
      if (availableSizes.length) {
        size = availableSizes.find((candidate) => candidate.legacyId === line.size_id) || null;
        if (!size) throw new ConvexError(`Choose an available size for ${item.name}.`);
      } else if (line.size_id !== null) {
        throw new ConvexError(`${item.name} does not have that size.`);
      }
      let basePaise = size?.pricePaise ?? item.pricePaise;
      const categoryMaps = await ctx.db.query("categoryAddons")
        .withIndex("by_category", (q) => q.eq("categoryId", item.categoryId))
        .take(100);
      const itemMaps = await ctx.db.query("menuItemAddons")
        .withIndex("by_menuItem", (q) => q.eq("menuItemId", item._id))
        .take(100);
      const allowed = new Map<number, { addon: Doc<"addons">; base?: number; bySize: Map<number, number> }>();
      for (const mapping of categoryMaps) {
        const addon = await ctx.db.get(mapping.addonId);
        if (addon?.isAvailable) allowed.set(addon.legacyId, { addon, base: mapping.priceOverridePaise ?? addon.pricePaise, bySize: new Map() });
      }
      for (const mapping of itemMaps) {
        const addon = await ctx.db.get(mapping.addonId);
        if (!addon?.isAvailable) continue;
        const existing = allowed.get(addon.legacyId) || { addon, base: addon.pricePaise, bySize: new Map<number, number>() };
        if (mapping.sizeId) {
          const mappedSize = await ctx.db.get(mapping.sizeId);
          if (mappedSize && mapping.priceOverridePaise !== undefined) existing.bySize.set(mappedSize.legacyId, mapping.priceOverridePaise);
        } else if (mapping.priceOverridePaise !== undefined) existing.base = mapping.priceOverridePaise;
        allowed.set(addon.legacyId, existing);
      }
      const selectedAddons: Array<{ name: string; pricePaise: number }> = [];
      for (const addonId of line.addon_ids) {
        const entry = allowed.get(addonId);
        if (!entry) throw new ConvexError(`An add-on is not available for ${item.name}.`);
        const addonPrice = (size ? entry.bySize.get(size.legacyId) : undefined) ?? entry.base ?? entry.addon.pricePaise;
        selectedAddons.push({ name: entry.addon.name, pricePaise: addonPrice });
        basePaise += addonPrice;
      }
      subtotalPaise += basePaise * line.quantity;
      orderLineSnapshots.push({
        itemId: item._id,
        name: item.name,
        pricePaise: basePaise,
        sizeName: size?.name,
        sizePricePaise: size?.pricePaise,
        emoji: item.emoji,
        quantity: line.quantity,
        addons: selectedAddons,
      });
    }

    let discountPaise = 0;
    let coupon: Doc<"coupons"> | null = null;
    const couponCode = args.coupon_code?.trim().toUpperCase();
    if (couponCode) {
      coupon = await ctx.db.query("coupons").withIndex("by_code", (q) => q.eq("code", couponCode)).unique();
      if (!coupon || !coupon.active || (coupon.expiresAt !== undefined && coupon.expiresAt < Date.now()) ||
        (coupon.maxUses !== undefined && coupon.uses >= coupon.maxUses)) {
        throw new ConvexError("Invalid or expired promo code.");
      }
      const subtotalRupees = Math.floor(subtotalPaise / 100);
      const discountRupees = coupon.discountType === "percent"
        ? Math.floor((subtotalRupees * coupon.value / 100) + 0.5)
        : Math.min(coupon.value, subtotalRupees);
      discountPaise = Math.min(subtotalPaise, discountRupees * 100);
    }
    const deliveryFeePaise = subtotalPaise >= 49900 ? 0 : 4000;
    const taxPaise = Math.round(subtotalPaise * 0.05 / 100) * 100;
    const totalPaise = Math.max(0, subtotalPaise + deliveryFeePaise + taxPaise - discountPaise);

    for (const [legacyId, quantity] of requestedByItem) {
      const item = itemDocs.get(legacyId)!;
      if (item.stockQuantity === null) continue;
      const remaining = item.stockQuantity - quantity;
      await ctx.db.patch(item._id, { stockQuantity: remaining, inStock: remaining > 0 });
    }
    if (coupon && discountPaise > 0) await ctx.db.patch(coupon._id, { uses: coupon.uses + 1 });

    let orderNumber = "";
    for (let attempt = 0; attempt < 3; attempt++) {
      orderNumber = `SP${crypto.randomUUID().replaceAll("-", "").slice(0, 32).toUpperCase()}`;
      const duplicate = await ctx.db.query("orders")
        .withIndex("by_orderNumber", (q) => q.eq("orderNumber", orderNumber))
        .unique();
      if (!duplicate) break;
      if (attempt === 2) throw new ConvexError("Could not generate an order number. Please retry.");
    }
    const now = Date.now();
    const legacyId = Math.floor(now * 100 + Math.random() * 100);
    const orderId = await ctx.db.insert("orders", {
      legacyId,
      orderNumber,
      idempotencyKey: args.idempotency_key,
      customerId: customer._id,
      customerName: customer.name,
      customerPhone: customer.phone,
      channel: args.channel,
      status: "pending",
      paymentStatus: args.channel === "online" ? "pending" : "not_required",
      quoteConfirmed: false,
      deliveryAddressId: address.legacyId,
      deliveryAddress: address.addressLine,
      deliveryCity: address.city,
      deliveryPincode: address.pincode,
      codCollected: false,
      subtotalPaise,
      deliveryFeePaise,
      taxPaise,
      discountPaise,
      totalPaise,
      couponCode: discountPaise > 0 ? couponCode : undefined,
      activeCustomerKey: customer._id,
      createdAt: now,
      updatedAt: now,
    });
    await updateOrderStats(ctx, undefined, {
      status: "pending", createdAt: now, updatedAt: now, totalPaise, refundedPaise: 0,
    });
    for (const line of orderLineSnapshots) {
      await ctx.db.insert("orderItems", {
        orderId,
        menuItemId: line.itemId,
        name: line.name,
        pricePaise: line.pricePaise,
        sizeName: line.sizeName,
        sizePricePaise: line.sizePricePaise,
        addons: line.addons,
        emoji: line.emoji,
        quantity: line.quantity,
      });
    }
    if (coupon && discountPaise > 0) await ctx.db.insert("couponRedemptions", { couponId: coupon._id, orderId, createdAt: now });
    return {
      ok: true,
      order_number: orderNumber,
      subtotal: money(subtotalPaise),
      delivery_fee: money(deliveryFeePaise),
      tax: money(taxPaise),
      discount: money(discountPaise),
      total: money(totalPaise),
    };
  },
});

export const createCakeRequest = mutation({
  args: {
    description: v.string(),
    required_date: v.string(),
    payment_method: v.union(v.literal("online"), v.literal("cod")),
    address_id: v.number(),
    idempotency_key: v.string(),
    reference_image_id: v.optional(v.id("_storage")),
  },
  handler: async (ctx, args) => {
    const { customer } = await requireCustomer(ctx);
    const description = args.description.trim();
    if (!description || description.length > 1000 || !/^\d{4}-\d{2}-\d{2}$/.test(args.required_date) || !validRequestKey(args.idempotency_key)) {
      throw new ConvexError("Check the cake details, date, and delivery address.");
    }
    const requiredDate = new Date(`${args.required_date}T00:00:00.000Z`);
    if (!Number.isFinite(requiredDate.getTime()) || requiredDate.toISOString().slice(0, 10) !== args.required_date ||
      args.required_date < new Date().toISOString().slice(0, 10)) {
      throw new ConvexError("Choose a valid required date that is not in the past.");
    }
    const replay = await ctx.db.query("orders")
      .withIndex("by_idempotencyKey", (q) => q.eq("idempotencyKey", args.idempotency_key)).unique();
    if (replay) {
      if (replay.customerId !== customer._id) throw new ConvexError("This request key has already been used.");
      return { ok: true, order_number: replay.orderNumber };
    }
    const address = await ctx.db.query("customerAddresses")
      .withIndex("by_legacyId", (q) => q.eq("legacyId", args.address_id)).unique();
    if (!address || address.customerId !== customer._id) throw new ConvexError("Please select one of your saved delivery addresses.");
    const activeOrders = await ctx.db.query("orders")
      .withIndex("by_customer_createdAt", (q) => q.eq("customerId", customer._id)).order("desc").take(100);
    if (activeOrders.some((order) => !["delivered", "rejected"].includes(order.status))) {
      throw new ConvexError("You already have an active order. Track it before starting another request.");
    }
    if (args.reference_image_id) {
      const metadata = await ctx.storage.getMetadata(args.reference_image_id);
      if (!metadata || metadata.size <= 0 || metadata.size > 2 * 1024 * 1024 ||
        !["image/jpeg", "image/png", "image/webp"].includes(metadata.contentType || "")) {
        throw new ConvexError("Upload one valid JPEG, PNG, or WebP cake photo up to 2 MB.");
      }
    }
    let orderNumber = "";
    for (let attempt = 0; attempt < 3; attempt++) {
      orderNumber = `SP${crypto.randomUUID().replaceAll("-", "").slice(0, 32).toUpperCase()}`;
      const duplicate = await ctx.db.query("orders")
        .withIndex("by_orderNumber", (q) => q.eq("orderNumber", orderNumber)).unique();
      if (!duplicate) break;
      if (attempt === 2) throw new ConvexError("Could not generate an order number. Please retry.");
    }
    const now = Date.now();
    const legacyId = Math.floor(now * 100 + Math.random() * 100);
    const orderId = await ctx.db.insert("orders", {
      legacyId,
      orderNumber,
      idempotencyKey: args.idempotency_key,
      customerId: customer._id,
      customerName: customer.name,
      customerPhone: customer.phone,
      channel: args.payment_method,
      status: "pending",
      paymentStatus: args.payment_method === "online" ? "pending" : "not_required",
      customCakeDescription: description,
      customCakeDeliveryDate: requiredDate.getTime(),
      customCakeReferenceStorageId: args.reference_image_id,
      quoteConfirmed: false,
      deliveryAddressId: address.legacyId,
      deliveryAddress: address.addressLine,
      deliveryCity: address.city,
      deliveryPincode: address.pincode,
      codCollected: false,
      subtotalPaise: 0,
      deliveryFeePaise: 0,
      taxPaise: 0,
      discountPaise: 0,
      totalPaise: 0,
      activeCustomerKey: customer._id,
      createdAt: now,
      updatedAt: now,
    });
    await updateOrderStats(ctx, undefined, {
      status: "pending", createdAt: now, updatedAt: now, totalPaise: 0, refundedPaise: 0,
    });
    await ctx.db.insert("orderItems", {
      orderId,
      name: "Custom cake request",
      pricePaise: 0,
      addons: [],
      emoji: "🎂",
      quantity: 1,
    });
    return { ok: true, order_number: orderNumber };
  },
});

export const confirmCakeQuote = mutation({
  args: { orderNumber: v.string() },
  handler: async (ctx, args) => {
    const { customer } = await requireCustomer(ctx);
    const order = await ctx.db.query("orders")
      .withIndex("by_orderNumber", (q) => q.eq("orderNumber", args.orderNumber.trim().toUpperCase())).unique();
    if (!order || order.customerId !== customer._id || !order.customCakeDescription) throw new ConvexError("Cake request not found.");
    if (order.status !== "accepted" || !order.quotePaise || order.quotePaise < 100) throw new ConvexError("The bakery has not set a quote for this cake yet.");
    if (order.quoteConfirmed) return { ok: true, status: order.status };
    const status = order.channel === "cod" ? "preparing" : "accepted";
    const updatedAt = Date.now();
    await ctx.db.patch(order._id, {
      quoteConfirmed: true,
      paymentStatus: order.channel === "online" ? "pending" : "not_required",
      status,
      updatedAt,
    });
    await updateOrderStats(ctx, order, { ...order, status, updatedAt });
    return { ok: true, status };
  },
});
