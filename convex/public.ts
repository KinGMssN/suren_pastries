import { ConvexError, v } from "convex/values";
import { query } from "./_generated/server";

function rupees(paise: number) {
  return Number((paise / 100).toFixed(2));
}

export const getMenu = query({
  args: {},
  handler: async (ctx) => {
    const categories = await ctx.db.query("categories").withIndex("by_sortOrder").take(100);
    const result: Record<string, unknown[]> = {};
    for (const category of categories.sort((a, b) => a.sortOrder - b.sortOrder)) {
      const items = await ctx.db.query("menuItems")
        .withIndex("by_category", (q) => q.eq("categoryId", category._id))
        .take(200);
      const rendered = [];
      for (const item of items.filter((row) => row.isAvailable).sort((a, b) => a.legacyId - b.legacyId)) {
        const [sizeRows, itemMaps, categoryMaps, image] = await Promise.all([
          ctx.db.query("menuItemSizes")
            .withIndex("by_menuItem_available_order", (q) => q.eq("menuItemId", item._id).eq("isAvailable", true))
            .take(40),
          ctx.db.query("menuItemAddons").withIndex("by_menuItem", (q) => q.eq("menuItemId", item._id)).take(100),
          ctx.db.query("categoryAddons").withIndex("by_category", (q) => q.eq("categoryId", category._id)).take(100),
          item.imageStorageId ? ctx.storage.getUrl(item.imageStorageId) : null,
        ]);
        const sizes = sizeRows.sort((a, b) => a.displayOrder - b.displayOrder || a.legacyId - b.legacyId);
        const allowed = new Map<string, { legacyId: number; name: string; pricePaise: number; sizePrices: Record<string, number> }>();
        for (const mapping of categoryMaps) {
          const addon = await ctx.db.get(mapping.addonId);
          if (!addon?.isAvailable) continue;
          allowed.set(addon._id, {
            legacyId: addon.legacyId,
            name: addon.name,
            pricePaise: mapping.priceOverridePaise ?? addon.pricePaise,
            sizePrices: {},
          });
        }
        for (const mapping of itemMaps) {
          const addon = await ctx.db.get(mapping.addonId);
          if (!addon?.isAvailable) continue;
          const row = allowed.get(addon._id) || {
            legacyId: addon.legacyId,
            name: addon.name,
            pricePaise: addon.pricePaise,
            sizePrices: {},
          };
          if (mapping.sizeId) {
            const size = await ctx.db.get(mapping.sizeId);
            if (size && mapping.priceOverridePaise !== undefined) row.sizePrices[String(size.legacyId)] = mapping.priceOverridePaise;
          } else if (mapping.priceOverridePaise !== undefined) {
            row.pricePaise = mapping.priceOverridePaise;
          }
          allowed.set(addon._id, row);
        }
        const addons = [...allowed.values()].sort((a, b) => a.name.localeCompare(b.name)).map((addon) => ({
          id: addon.legacyId,
          name: addon.name,
          price: rupees(addon.pricePaise),
          size_prices: Object.fromEntries(Object.entries(addon.sizePrices).map(([id, price]) => [id, rupees(price)])),
        }));
        rendered.push({
          id: item.legacyId,
          name: item.name,
          description: item.description,
          price: rupees(item.pricePaise),
          emoji: item.emoji,
          tag: item.tag,
          category_id: category.legacyId,
          category: category.name,
          stock_quantity: item.stockQuantity,
          is_available: item.isAvailable,
          in_stock: item.inStock && (item.stockQuantity === null || item.stockQuantity > 0),
          is_special: item.isSpecial,
          image: image || null,
          sizes: sizes.map((size) => ({
            id: size.legacyId,
            name: size.name,
            price: rupees(size.pricePaise),
            is_default: size.isDefault,
            display_order: size.displayOrder,
          })),
          addons,
        });
      }
      result[category.name] = rendered;
    }
    return result;
  },
});

export const getTeam = query({
  args: {},
  handler: async (ctx) => {
    const people = await ctx.db.query("teamMembers").withIndex("by_sortOrder").take(100);
    return Promise.all(people.filter((person) => person.published).map(async (person) => ({
      id: person._id,
      name: person.name,
      role: person.role,
      avatar: person.avatarEmoji,
      photo: person.photoStorageId ? await ctx.storage.getUrl(person.photoStorageId) : null,
    })));
  },
});

export const getSiteContent = query({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("siteContent").withIndex("by_key").take(200);
    return Object.fromEntries(rows.map((row) => [row.key, row.value]));
  },
});

export const applyCoupon = query({
  args: { code: v.string(), subtotal: v.number() },
  handler: async (ctx, args) => {
    const code = args.code.trim().toUpperCase();
    const subtotal = Math.max(0, Math.floor(args.subtotal));
    if (!code || subtotal <= 0) throw new ConvexError("Enter a valid promo code.");
    const coupon = await ctx.db.query("coupons").withIndex("by_code", (q) => q.eq("code", code)).unique();
    if (!coupon || !coupon.active || (coupon.expiresAt !== undefined && coupon.expiresAt < Date.now()) ||
      (coupon.maxUses !== undefined && coupon.uses >= coupon.maxUses)) {
      throw new ConvexError("Invalid or expired promo code.");
    }
    const discount = coupon.discountType === "percent"
      ? Math.floor((subtotal * coupon.value / 100) + 0.5)
      : Math.min(coupon.value, subtotal);
    return { ok: true, discount, code: coupon.code };
  },
});

export const trackOrder = query({
  args: { orderNumber: v.string() },
  handler: async (ctx, args) => {
    const order = await ctx.db.query("orders")
      .withIndex("by_orderNumber", (q) => q.eq("orderNumber", args.orderNumber.trim().toUpperCase()))
      .unique();
    if (!order) throw new ConvexError("Order not found. Check the order number and try again.");
    const items = await ctx.db.query("orderItems").withIndex("by_order", (q) => q.eq("orderId", order._id)).take(50);
    const date = new Date(order.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
    return {
      order_number: order.orderNumber,
      channel: order.channel,
      status: order.status,
      payment_status: order.paymentStatus,
      custom_cake_details: order.customCakeDescription ? {
        description: order.customCakeDescription,
        required_date: order.customCakeDeliveryDate ? new Date(order.customCakeDeliveryDate).toISOString().slice(0, 10) : null,
        has_reference_image: Boolean(order.customCakeReferenceStorageId),
      } : null,
      quote_confirmed: order.quoteConfirmed,
      rejection_message: order.status === "rejected" ? "Your order is rejected." : null,
      subtotal: rupees(order.subtotalPaise),
      delivery_fee: rupees(order.deliveryFeePaise),
      tax: rupees(order.taxPaise),
      discount: rupees(order.discountPaise),
      total: rupees(order.totalPaise),
      created_at: date,
      delivered_at: order.deliveredAt ? new Date(order.deliveredAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : null,
      has_delivery_person: Boolean(order.deliveryPersonId),
      items: items.map((item) => ({
        name: item.name,
        qty: item.quantity,
        price: rupees(item.pricePaise),
        addons: item.addons,
        size_name: item.sizeName,
      })),
    };
  },
});
