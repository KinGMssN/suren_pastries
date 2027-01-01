import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

const orderStatus = v.union(
  v.literal("pending"),
  v.literal("accepted"),
  v.literal("preparing"),
  v.literal("ready"),
  v.literal("delivered"),
  v.literal("rejected"),
);

const paymentStatus = v.union(
  v.literal("not_required"),
  v.literal("pending"),
  v.literal("paid"),
  v.literal("partially_refunded"),
  v.literal("refunded"),
  v.literal("failed"),
);

const orderChannel = v.union(
  v.literal("whatsapp"),
  v.literal("online"),
  v.literal("cod"),
);

export default defineSchema({
  customers: defineTable({
    authSubject: v.string(),
    email: v.optional(v.string()),
    phone: v.string(),
    name: v.string(),
    createdAt: v.number(),
    phoneVerifiedAt: v.optional(v.number()),
    active: v.boolean(),
  })
    .index("by_authSubject", ["authSubject"])
    .index("by_phone", ["phone"]),

  customerAddresses: defineTable({
    customerId: v.id("customers"),
    legacyId: v.number(),
    label: v.string(),
    addressLine: v.string(),
    city: v.string(),
    pincode: v.string(),
    isDefault: v.boolean(),
    createdAt: v.number(),
  })
    .index("by_customer", ["customerId"])
    .index("by_legacyId", ["legacyId"])
    .index("by_customer_default", ["customerId", "isDefault"]),

  admins: defineTable({
    authSubject: v.string(),
    username: v.string(),
    role: v.union(v.literal("super_admin"), v.literal("menu_admin")),
    active: v.boolean(),
    createdAt: v.number(),
  })
    .index("by_authSubject", ["authSubject"])
    .index("by_username", ["username"]),

  adminRoleAssignments: defineTable({
    email: v.string(),
    authSubject: v.optional(v.string()),
    role: v.union(v.literal("super_admin"), v.literal("menu_admin")),
    active: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_email", ["email"])
    .index("by_authSubject", ["authSubject"]),

  deliveryPeople: defineTable({
    authSubject: v.optional(v.string()),
    legacyId: v.optional(v.number()),
    name: v.string(),
    phone: v.string(),
    active: v.boolean(),
    phoneVerified: v.boolean(),
    passwordHash: v.optional(v.string()),
    passwordSalt: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_authSubject", ["authSubject"])
    .index("by_legacyId", ["legacyId"])
    .index("by_phone", ["phone"]),

  deliverySessions: defineTable({
    tokenHash: v.string(),
    deliveryPersonId: v.id("deliveryPeople"),
    active: v.boolean(),
    createdAt: v.number(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_deliveryPerson", ["deliveryPersonId"])
    .index("by_deliveryPerson_active", ["deliveryPersonId", "active"])
    .index("by_expiresAt", ["expiresAt"]),

  categories: defineTable({
    legacyId: v.number(),
    name: v.string(),
    sortOrder: v.number(),
  })
    .index("by_legacyId", ["legacyId"])
    .index("by_name", ["name"])
    .index("by_sortOrder", ["sortOrder"]),

  menuItems: defineTable({
    legacyId: v.number(),
    name: v.string(),
    description: v.string(),
    pricePaise: v.number(),
    emoji: v.string(),
    tag: v.string(),
    stockQuantity: v.union(v.number(), v.null()),
    isAvailable: v.boolean(),
    inStock: v.boolean(),
    isSpecial: v.boolean(),
    categoryId: v.id("categories"),
    imageStorageId: v.optional(v.id("_storage")),
    createdAt: v.number(),
  })
    .index("by_legacyId", ["legacyId"])
    .index("by_category", ["categoryId"])
    .index("by_available", ["isAvailable"])
    .index("by_special", ["isSpecial"]),

  menuItemSizes: defineTable({
    legacyId: v.number(),
    menuItemId: v.id("menuItems"),
    name: v.string(),
    pricePaise: v.number(),
    isDefault: v.boolean(),
    displayOrder: v.number(),
    isAvailable: v.boolean(),
  })
    .index("by_legacyId", ["legacyId"])
    .index("by_menuItem", ["menuItemId"])
    .index("by_menuItem_available_order", ["menuItemId", "isAvailable", "displayOrder"]),

  addons: defineTable({
    legacyId: v.number(),
    name: v.string(),
    pricePaise: v.number(),
    isAvailable: v.boolean(),
    displayOrder: v.number(),
  })
    .index("by_legacyId", ["legacyId"])
    .index("by_name", ["name"])
    .index("by_available_order", ["isAvailable", "displayOrder"]),

  menuItemAddons: defineTable({
    menuItemId: v.id("menuItems"),
    addonId: v.id("addons"),
    sizeId: v.optional(v.id("menuItemSizes")),
    priceOverridePaise: v.optional(v.number()),
  })
    .index("by_menuItem_addon", ["menuItemId", "addonId"])
    .index("by_menuItem", ["menuItemId"])
    .index("by_addon", ["addonId"])
    .index("by_size", ["sizeId"]),

  categoryAddons: defineTable({
    categoryId: v.id("categories"),
    addonId: v.id("addons"),
    priceOverridePaise: v.optional(v.number()),
  })
    .index("by_category_addon", ["categoryId", "addonId"])
    .index("by_category", ["categoryId"])
    .index("by_addon", ["addonId"]),

  teamMembers: defineTable({
    legacyId: v.optional(v.number()),
    name: v.string(),
    role: v.string(),
    avatarEmoji: v.string(),
    photoStorageId: v.optional(v.id("_storage")),
    sortOrder: v.number(),
    published: v.boolean(),
  }).index("by_legacyId", ["legacyId"]).index("by_sortOrder", ["sortOrder"]),

  coupons: defineTable({
    legacyId: v.optional(v.number()),
    code: v.string(),
    description: v.string(),
    discountType: v.union(v.literal("percent"), v.literal("flat")),
    value: v.number(),
    maxUses: v.optional(v.number()),
    uses: v.number(),
    expiresAt: v.optional(v.number()),
    active: v.boolean(),
  })
    .index("by_legacyId", ["legacyId"])
    .index("by_code", ["code"])
    .index("by_active_expiry", ["active", "expiresAt"]),

  orders: defineTable({
    legacyId: v.optional(v.number()),
    orderNumber: v.string(),
    idempotencyKey: v.optional(v.string()),
    customerId: v.optional(v.id("customers")),
    customerName: v.optional(v.string()),
    customerPhone: v.optional(v.string()),
    channel: orderChannel,
    status: orderStatus,
    paymentStatus,
    razorpayOrderId: v.optional(v.string()),
    razorpayPaymentId: v.optional(v.string()),
    refundedPaise: v.optional(v.number()),
    paymentCreationStartedAt: v.optional(v.number()),
    customCakeDescription: v.optional(v.string()),
    customCakeDeliveryDate: v.optional(v.number()),
    customCakeReferenceStorageId: v.optional(v.id("_storage")),
    quotePaise: v.optional(v.number()),
    quoteConfirmed: v.boolean(),
    deliveryAddressId: v.optional(v.number()),
    deliveryAddress: v.optional(v.string()),
    deliveryCity: v.optional(v.string()),
    deliveryPincode: v.optional(v.string()),
    deliveryPersonId: v.optional(v.id("deliveryPeople")),
    deliveredAt: v.optional(v.number()),
    codCollected: v.boolean(),
    subtotalPaise: v.number(),
    deliveryFeePaise: v.number(),
    taxPaise: v.number(),
    discountPaise: v.number(),
    totalPaise: v.number(),
    couponCode: v.optional(v.string()),
    activeCustomerKey: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_legacyId", ["legacyId"])
    .index("by_orderNumber", ["orderNumber"])
    .index("by_idempotencyKey", ["idempotencyKey"])
    .index("by_customer_createdAt", ["customerId", "createdAt"])
    .index("by_status_createdAt", ["status", "createdAt"])
    .index("by_channel_status_createdAt", ["channel", "status", "createdAt"])
    .index("by_deliveryPerson", ["deliveryPersonId"])
    .index("by_deliveryPerson_status", ["deliveryPersonId", "status"])
    .index("by_razorpayOrderId", ["razorpayOrderId"])
    .index("by_razorpayPaymentId", ["razorpayPaymentId"])
    .index("by_activeCustomerKey", ["activeCustomerKey"]),

  orderItems: defineTable({
    orderId: v.id("orders"),
    menuItemId: v.optional(v.id("menuItems")),
    name: v.string(),
    pricePaise: v.number(),
    sizeName: v.optional(v.string()),
    sizePricePaise: v.optional(v.number()),
    addons: v.array(
      v.object({
        name: v.string(),
        pricePaise: v.number(),
      }),
    ),
    emoji: v.string(),
    quantity: v.number(),
  }).index("by_order", ["orderId"]).index("by_menuItem", ["menuItemId"]),

  couponRedemptions: defineTable({
    couponId: v.id("coupons"),
    orderId: v.id("orders"),
    createdAt: v.number(),
  })
    .index("by_coupon", ["couponId"])
    .index("by_order", ["orderId"]),

  paymentWebhookEvents: defineTable({
    providerEventId: v.string(),
    eventType: v.string(),
    razorpayOrderId: v.optional(v.string()),
    orderId: v.optional(v.id("orders")),
    bodyDigest: v.string(),
    receivedAt: v.number(),
    processedAt: v.optional(v.number()),
    outcome: v.optional(v.string()),
  })
    .index("by_providerEventId", ["providerEventId"])
    .index("by_receivedAt", ["receivedAt"]),

  orderStats: defineTable({
    key: v.string(),
    state: v.union(v.literal("backfilling"), v.literal("ready")),
    backfillCursor: v.optional(v.string()),
    totalOrders: v.number(),
    pendingOrders: v.number(),
    grossRevenuePaise: v.number(),
    cancelledRevenuePaise: v.number(),
    refundedPaise: v.number(),
    netRevenuePaise: v.number(),
    lastUpdatedAt: v.number(),
    initializedAt: v.number(),
  }).index("by_key", ["key"]),

  orderStatsDaily: defineTable({
    day: v.string(),
    orders: v.number(),
    grossRevenuePaise: v.number(),
    cancelledRevenuePaise: v.number(),
    refundedPaise: v.number(),
    netRevenuePaise: v.number(),
  }).index("by_day", ["day"]),

  siteContent: defineTable({
    key: v.string(),
    value: v.string(),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  auditLogs: defineTable({
    actorSubject: v.string(),
    actorRole: v.string(),
    action: v.string(),
    resourceType: v.string(),
    resourceId: v.optional(v.string()),
    outcome: v.string(),
    createdAt: v.number(),
  })
    .index("by_actor_time", ["actorSubject", "createdAt"])
    .index("by_time", ["createdAt"]),

  dashboardExportLogs: defineTable({
    adminSubject: v.string(),
    exportType: v.string(),
    createdAt: v.number(),
  })
    .index("by_admin_time", ["adminSubject", "createdAt"])
    .index("by_time", ["createdAt"]),

  rateLimitBuckets: defineTable({
    keyHash: v.string(),
    action: v.string(),
    windowStartedAt: v.number(),
    count: v.number(),
    expiresAt: v.number(),
  })
    .index("by_key_action", ["keyHash", "action"])
    .index("by_expiresAt", ["expiresAt"]),

  dailyMetrics: defineTable({
    dateKey: v.string(),
    orderCount: v.number(),
    revenuePaise: v.number(),
    completedCount: v.number(),
    updatedAt: v.number(),
  }).index("by_dateKey", ["dateKey"]),
});
