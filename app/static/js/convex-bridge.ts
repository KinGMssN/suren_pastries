import { Clerk } from "@clerk/clerk-js";
import { ui } from "@clerk/ui";
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";

declare global {
  interface Window {
    SUREN_CONFIG?: {
      environment?: string;
      convexUrl?: string;
      convexSiteUrl?: string;
      clerkPublishableKey?: string;
    };
    SUREN_AUTH?: {
      clerk: Clerk | null;
      isSignedIn: () => boolean;
      customerProfile: () => { name: string; email: string };
    };
    SUREN_BRIDGE_READY?: Promise<void>;
  }
}

const api = anyApi;
const config = window.SUREN_CONFIG || {};
const deploymentUrl = config.convexUrl || "";
let clerk: Clerk | null = null;
let convex: ConvexHttpClient | null = null;
let initError = "";

function renderSetupMessage(target: HTMLElement, message: string) {
  const box = document.createElement("p");
  box.className = "acct-note";
  box.setAttribute("role", "status");
  box.textContent = message;
  target.replaceChildren(box);
}

async function initialize() {
  if (config.clerkPublishableKey) {
    clerk = new Clerk(config.clerkPublishableKey);
    await clerk.load({ ui });
    const widget = document.getElementById("clerk-auth-widget") as HTMLDivElement | null;
    const path = window.location.pathname.replace(/\/$/, "");
    if (path === "/sso-callback") {
      await clerk.handleRedirectCallback({
        signInForceRedirectUrl: "/account",
        signUpForceRedirectUrl: "/account",
      });
    } else if (widget && !clerk.isSignedIn) {
      if (path === "/admin/login") {
        clerk.mountSignIn(widget, { forceRedirectUrl: "/admin" });
      } else if (path === "/delivery") {
        clerk.mountSignIn(widget, { forceRedirectUrl: "/delivery" });
      }
    }
    const bootstrapPanel = document.getElementById("admin-bootstrap-panel");
    if (bootstrapPanel) {
      bootstrapPanel.hidden = !clerk.isSignedIn;
      if (clerk.isSignedIn && widget) widget.hidden = true;
    }
  }
  if (deploymentUrl) {
    convex = new ConvexHttpClient(deploymentUrl, { logger: false });
  }
  window.SUREN_AUTH = {
    clerk,
    isSignedIn: () => Boolean(clerk?.isSignedIn),
    customerProfile: () => ({
      name: clerk?.user?.fullName || "",
      email: clerk?.user?.primaryEmailAddress?.emailAddress || "",
    }),
  };
}

const ready = initialize().catch((error: unknown) => {
  initError = error instanceof Error ? error.message : "The staging services could not be initialized.";
  console.error("Suren staging initialization failed.", initError);
  const callbackStatus = document.getElementById("sso-callback-status");
  if (callbackStatus) {
    callbackStatus.textContent = "Google sign-in could not be completed. Return to the sign-in page and try again.";
  }
});
window.SUREN_BRIDGE_READY = ready;

async function getClient() {
  await ready;
  if (!deploymentUrl || !convex) throw new Error(initError || "Staging data services are not configured yet.");
  if (clerk?.session) {
    const token = await clerk.session.getToken({ template: "convex" });
    if (token) convex.setAuth(token);
    else convex.clearAuth();
  } else {
    convex.clearAuth();
  }
  return convex;
}

async function bodyJson(input: RequestInfo | URL, init?: RequestInit) {
  let raw = init?.body;
  if (raw === undefined && input instanceof Request) raw = await input.clone().text();
  if (typeof raw !== "string" || !raw) return {};
  try { return JSON.parse(raw) as Record<string, unknown>; }
  catch { return {}; }
}

async function uploadCakeReference(client: ConvexHttpClient, dataUri: unknown) {
  if (typeof dataUri !== "string") return undefined;
  const match = dataUri.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]*={0,2})$/);
  if (!match) throw new Error("Upload one valid JPEG, PNG, or WebP cake photo up to 2 MB.");
  const binary = atob(match[2]);
  if (!binary.length || binary.length > 2 * 1024 * 1024) throw new Error("Cake photos must be 2 MB or smaller.");
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const validHeader = match[1] === "image/png"
    ? bytes[0] === 0x89 && new TextDecoder().decode(bytes.slice(1, 4)) === "PNG"
    : match[1] === "image/jpeg"
      ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : new TextDecoder().decode(bytes.slice(0, 4)) === "RIFF" && new TextDecoder().decode(bytes.slice(8, 12)) === "WEBP";
  if (!validHeader) throw new Error("The cake photo contents do not match its image format.");
  const uploadUrl = await client.mutation(api.media.generateCakeReferenceUploadUrl, {});
  const upload = await fetch(uploadUrl, {
    method: "POST",
    headers: { "Content-Type": match[1] },
    body: new Blob([bytes], { type: match[1] }),
  });
  if (!upload.ok) throw new Error("Could not store the cake photo. Please try again.");
  const result = await upload.json() as { storageId?: string };
  if (!result.storageId) throw new Error("Could not store the cake photo. Please try again.");
  return result.storageId;
}

function toPaise(value: unknown) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > 10_000_000) throw new Error("Enter a valid amount.");
  return Math.round(amount * 100);
}

async function uploadAdminImage(client: ConvexHttpClient, dataUri: unknown) {
  if (typeof dataUri !== "string") return undefined;
  const match = dataUri.match(/^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]*={0,2})$/);
  if (!match) throw new Error("Upload a valid PNG or JPG photo up to 2 MB.");
  const binary = atob(match[2]);
  if (!binary.length || binary.length > 2 * 1024 * 1024) throw new Error("Photos must be 2 MB or smaller.");
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const validHeader = match[1] === "image/png"
    ? bytes[0] === 0x89 && new TextDecoder().decode(bytes.slice(1, 4)) === "PNG"
    : bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (!validHeader) throw new Error("The photo contents do not match its image format.");
  const uploadUrl = await client.mutation(api.media.generateAdminUploadUrl, {});
  const upload = await fetch(uploadUrl, {
    method: "POST", headers: { "Content-Type": match[1] }, body: new Blob([bytes], { type: match[1] }),
  });
  if (!upload.ok) throw new Error("Could not store the photo. Please try again.");
  const result = await upload.json() as { storageId?: string };
  if (!result.storageId) throw new Error("Could not store the photo. Please try again.");
  return result.storageId;
}

function jsonBodyArray(value: unknown) {
  return Array.isArray(value) ? value as Record<string, unknown>[] : [];
}

function jsonResponse(data: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...extraHeaders },
  });
}

function errorResponse(error: unknown, path: string) {
  const message = error instanceof Error ? error.message : "Request failed.";
  const status = /not found/i.test(message) ? 404
    : /authentication|required|access is unavailable|admin access|delivery session is unavailable/i.test(message) ? 401
      : 400;
  if (status === 401 && path.startsWith("/api/admin/")) window.location.assign("/admin/login");
  return jsonResponse({ ok: false, error: message }, status);
}

async function handleApi(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = input instanceof Request ? input : null;
  const url = new URL(request?.url || String(input), window.location.origin);
  const path = url.pathname;
  const method = (init?.method || request?.method || "GET").toUpperCase();
  const data = await bodyJson(input, init);
  if (path === "/api/csrf-token") return jsonResponse({ csrf_token: "static-pages-use-clerk-jwt" });

  try {
    const client = await getClient();
    if (path === "/api/menu" && method === "GET") return jsonResponse(await client.query(api.public.getMenu, {}));
    if (path === "/api/team" && method === "GET") return jsonResponse(await client.query(api.public.getTeam, {}));
    if (path === "/api/content" && method === "GET") return jsonResponse(await client.query(api.public.getSiteContent, {}));
    if (path === "/api/coupon/apply" && method === "POST") {
      return jsonResponse(await client.query(api.public.applyCoupon, {
        code: String(data.code || ""), subtotal: Number(data.subtotal || 0),
      }));
    }
    if (path === "/api/customer/me" && method === "GET") {
      if (clerk?.isSignedIn) await client.mutation(api.customer.syncProfileEmail, {});
      const result = await client.query(api.customer.getMe, {});
      return jsonResponse({ ok: true, ...result });
    }
    if (path === "/api/customer/profile" && method === "POST") {
      const customer = await client.mutation(api.customer.completeProfile, {
        name: String(data.name || ""),
        phone: String(data.phone || ""),
      });
      return jsonResponse({ ok: true, authenticated: true, customer });
    }
    if (path === "/api/customer/logout" && method === "POST") {
      await clerk?.signOut();
      localStorage.removeItem("surenCustomer");
      return jsonResponse({ ok: true });
    }
    if (path === "/api/customer/account" && method === "DELETE") {
      const result = await client.mutation(api.customer.deleteAccount, {});
      await clerk?.signOut();
      localStorage.removeItem("surenCustomer");
      return jsonResponse(result);
    }
    if (path === "/api/customer/addresses" && method === "GET") {
      return jsonResponse(await client.query(api.customer.listAddresses, {}));
    }
    if (path === "/api/customer/addresses" && method === "POST") {
      return jsonResponse(await client.mutation(api.customer.addAddress, {
        label: String(data.label || "Home"),
        address_line: String(data.address_line || ""),
        city: String(data.city || ""),
        pincode: String(data.pincode || ""),
        is_default: Boolean(data.is_default),
      }));
    }
    const addressMatch = path.match(/^\/api\/customer\/addresses\/(\d+)$/);
    if (addressMatch && method === "DELETE") {
      return jsonResponse(await client.mutation(api.customer.deleteAddress, { id: Number(addressMatch[1]) }));
    }
    if (addressMatch && method === "PUT") {
      return jsonResponse(await client.mutation(api.customer.updateAddress, {
        id: Number(addressMatch[1]),
        label: typeof data.label === "string" ? data.label : undefined,
        address_line: typeof data.address_line === "string" ? data.address_line : undefined,
        city: typeof data.city === "string" ? data.city : undefined,
        pincode: typeof data.pincode === "string" ? data.pincode : undefined,
        is_default: Boolean(data.is_default),
      }));
    }
    if (path === "/api/customer/active-order" && method === "GET") {
      return jsonResponse(await client.query(api.customer.activeOrder, {}));
    }
    if (path === "/api/customer/orders" && method === "GET") {
      const result = await client.query(api.customer.orderHistory, {
        page: Number(url.searchParams.get("page") || "1"),
      });
      return jsonResponse(result.orders, 200, { "X-Has-More": String(result.hasMore) });
    }
    const trackMatch = path.match(/^\/api\/orders\/track\/([^/]+)$/);
    if (trackMatch && method === "GET") {
      if (url.searchParams.get("include_reference_image") === "1") {
        const token = await clerk?.session?.getToken({ template: "convex" });
        if (!token || !config.convexSiteUrl) return jsonResponse({ ok: false, error: "Sign in to view this private cake photo." }, 401);
        const referenceUrl = `${config.convexSiteUrl.replace(/\/$/, "")}/private/cake-reference/${encodeURIComponent(decodeURIComponent(trackMatch[1]))}`;
        return await fetch(referenceUrl, { headers: { Authorization: `Bearer ${token}` } });
      }
      return jsonResponse(await client.query(api.public.trackOrder, { orderNumber: decodeURIComponent(trackMatch[1]) }));
    }
    const referenceMatch = path.match(/^\/api\/orders\/track\/([^/]+)\/reference$/);
    if (referenceMatch && method === "GET") {
      const token = await clerk?.session?.getToken({ template: "convex" });
      if (!token || !config.convexSiteUrl) return jsonResponse({ ok: false, error: "Sign in to view this private cake photo." }, 401);
      const referenceUrl = `${config.convexSiteUrl.replace(/\/$/, "")}/private/cake-reference/${encodeURIComponent(decodeURIComponent(referenceMatch[1]))}`;
      return await fetch(referenceUrl, { headers: { Authorization: `Bearer ${token}` } });
    }
    if (path === "/api/admin/stats" && method === "GET") {
      return jsonResponse(await client.query(api.admin.stats, {}));
    }
    if (path === "/api/admin/stats/initialize" && method === "POST") {
      return jsonResponse(await client.mutation(api.admin.initializeOrderStats, {}));
    }
    if (path === "/api/admin/dashboard/export" && method === "POST") {
      const stats = await client.query(api.admin.stats, {});
      const exportedOrders: Record<string, unknown>[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < 100; page++) {
        const result = await client.query(api.admin.exportOrdersPage, {
          paginationOpts: { numItems: 100, cursor },
        });
        exportedOrders.push(...result.page);
        cursor = result.continueCursor;
        if (result.isDone) break;
        if (page === 99) throw new Error("The report exceeds the 10,000-order export limit. Export older orders in smaller batches from the Convex dashboard.");
      }
      await client.mutation(api.admin.recordDashboardExport, {});
      const now = new Date();
      const filename = `suren-pastries-dashboard-${now.toISOString().replace(/[:.]/g, "-")}.json`;
      const summary = {
        total_orders: stats.total_orders,
        pending_orders: stats.pending_orders,
        revenue: stats.revenue,
        menu_count: stats.menu_count,
        daily: stats.daily,
        timestamps: stats.timestamps,
      };
      return new Response(JSON.stringify({ generated_at: now.toISOString(), summary, orders: exportedOrders }, null, 2), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "no-store",
        },
      });
    }
    if (path === "/api/admin/delivery-people" && method === "GET") {
      return jsonResponse(await client.query(api.admin.listDeliveryPeople, {}));
    }
    if (path === "/api/admin/delivery-people" && method === "POST") {
      return jsonResponse(await client.mutation(api.admin.saveDeliveryPerson, {
        name: String(data.name || ""), phone: String(data.phone || ""), password: String(data.password || ""),
      }));
    }
    const deliveryPersonMatch = path.match(/^\/api\/admin\/delivery-people\/(\d+)(?:\/(toggle|password))?$/);
    if (deliveryPersonMatch && deliveryPersonMatch[2] === "password" && method === "POST") {
      return jsonResponse(await client.mutation(api.admin.resetDeliveryPassword, {
        id: Number(deliveryPersonMatch[1]), password: String(data.password || ""),
      }));
    }
    if (deliveryPersonMatch && deliveryPersonMatch[2] === "toggle" && method === "POST") {
      return jsonResponse(await client.mutation(api.admin.toggleDeliveryPerson, { id: Number(deliveryPersonMatch[1]) }));
    }
    if (deliveryPersonMatch && !deliveryPersonMatch[2] && method === "PUT") {
      return jsonResponse(await client.mutation(api.admin.saveDeliveryPerson, {
        id: Number(deliveryPersonMatch[1]), name: String(data.name || ""), phone: String(data.phone || ""),
        ...(typeof data.password === "string" && data.password ? { password: data.password } : {}),
      }));
    }
    if (deliveryPersonMatch && !deliveryPersonMatch[2] && method === "DELETE") {
      return jsonResponse(await client.mutation(api.admin.deleteDeliveryPerson, { id: Number(deliveryPersonMatch[1]) }));
    }
    if (path === "/api/admin/roles" && method === "GET") {
      return jsonResponse(await client.query(api.admin.listAdminAssignments, {}));
    }
    if (path === "/api/admin/roles" && method === "POST") {
      return jsonResponse(await client.mutation(api.admin.assignAdminRole, {
        email: String(data.email || ""),
        role: String(data.role || "") as "admin" | "super_admin",
      }));
    }
    const adminActiveMatch = path.match(/^\/api\/admin\/roles\/([^/]+)\/active$/);
    if (adminActiveMatch && method === "POST") {
      return jsonResponse(await client.mutation(api.admin.setAdminActive, {
        email: decodeURIComponent(adminActiveMatch[1]), active: Boolean(data.active),
      }));
    }
    if (path === "/api/admin/menu" && method === "GET") {
      const result = await client.query(api.admin.listMenu, { page: Number(url.searchParams.get("page") || "1") });
      return jsonResponse(result.items, 200, { "X-Has-More": String(result.hasMore) });
    }
    if (path === "/api/admin/menu/import" && method === "POST") {
      const seedResponse = await fetch("/public-seed.json", { cache: "no-store" });
      if (!seedResponse.ok) throw new Error("The checked-in catalog seed could not be loaded.");
      return jsonResponse(await client.mutation(api.admin.seedCatalog, { payload: await seedResponse.json() }));
    }
    if (path === "/api/admin/menu" && (method === "POST" || method === "PUT")) {
      const imageStorageId = await uploadAdminImage(client, data.image);
      const sizes = jsonBodyArray(data.sizes).map((row) => ({
        name: String(row.name || ""), pricePaise: toPaise(row.price),
        isDefault: Boolean(row.is_default), isAvailable: row.is_available !== false,
      }));
      const addons = jsonBodyArray(data.addons).map((row) => ({
        name: String(row.name || ""), pricePaise: toPaise(row.price),
        sizePrices: Object.fromEntries(Object.entries((row.size_prices || {}) as Record<string, unknown>)
          .map(([name, price]) => [name, toPaise(price)])),
      }));
      return jsonResponse(await client.mutation(api.admin.saveMenuItem, {
        itemId: undefined,
        name: String(data.name || ""), description: String(data.description || ""),
        pricePaise: toPaise(data.price), category: String(data.category || ""),
        tag: String(data.tag || ""), emoji: String(data.emoji || "🍰"),
        in_stock: Boolean(data.in_stock), is_special: Boolean(data.is_special),
        stock_quantity: data.stock_quantity === null ? null : Number(data.stock_quantity),
        sizes, addons, imageStorageId: imageStorageId as never,
      }));
    }
    const menuItemMatch = path.match(/^\/api\/admin\/menu\/(\d+)(?:\/(toggle|stock|special))?$/);
    if (menuItemMatch && menuItemMatch[2] && method === "POST") {
      const flag = menuItemMatch[2] === "toggle" ? "availability" : menuItemMatch[2];
      return jsonResponse(await client.mutation(api.admin.setMenuFlag, { id: Number(menuItemMatch[1]), flag }));
    }
    if (menuItemMatch && !menuItemMatch[2] && method === "PUT") {
      const imageStorageId = await uploadAdminImage(client, data.image);
      const sizes = jsonBodyArray(data.sizes).map((row) => ({
        name: String(row.name || ""), pricePaise: toPaise(row.price),
        isDefault: Boolean(row.is_default), isAvailable: row.is_available !== false,
      }));
      const addons = jsonBodyArray(data.addons).map((row) => ({
        name: String(row.name || ""), pricePaise: toPaise(row.price),
        sizePrices: Object.fromEntries(Object.entries((row.size_prices || {}) as Record<string, unknown>)
          .map(([name, price]) => [name, toPaise(price)])),
      }));
      return jsonResponse(await client.mutation(api.admin.saveMenuItem, {
        itemId: Number(menuItemMatch[1]), name: String(data.name || ""),
        description: String(data.description || ""), pricePaise: toPaise(data.price),
        category: String(data.category || ""), tag: String(data.tag || ""),
        emoji: String(data.emoji || "🍰"), in_stock: Boolean(data.in_stock),
        is_special: Boolean(data.is_special),
        stock_quantity: data.stock_quantity === null ? null : Number(data.stock_quantity),
        sizes, addons, imageStorageId: imageStorageId as never,
      }));
    }
    if (menuItemMatch && !menuItemMatch[2] && method === "DELETE") {
      return jsonResponse(await client.mutation(api.admin.deleteMenuItem, { id: Number(menuItemMatch[1]) }));
    }
    if (path === "/api/admin/addons" && method === "GET") {
      return jsonResponse(await client.query(api.admin.listAddons, {}));
    }
    if (path === "/api/admin/addons" && method === "POST") {
      return jsonResponse(await client.mutation(api.admin.saveAddon, {
        name: String(data.name || ""), pricePaise: toPaise(data.price), isAvailable: Boolean(data.is_available),
        itemIds: jsonBodyArray(data.item_ids).map(Number), categoryIds: jsonBodyArray(data.category_ids).map(Number),
      }));
    }
    const addonMatch = path.match(/^\/api\/admin\/addons\/(\d+)$/);
    if (addonMatch && method === "PUT") {
      return jsonResponse(await client.mutation(api.admin.saveAddon, {
        addonId: Number(addonMatch[1]), name: String(data.name || ""), pricePaise: toPaise(data.price),
        isAvailable: Boolean(data.is_available), itemIds: jsonBodyArray(data.item_ids).map(Number),
        categoryIds: jsonBodyArray(data.category_ids).map(Number),
      }));
    }
    if (addonMatch && method === "DELETE") {
      return jsonResponse(await client.mutation(api.admin.deleteAddon, { id: Number(addonMatch[1]) }));
    }
    if (path === "/api/admin/coupons" && method === "GET") {
      return jsonResponse(await client.query(api.admin.listCoupons, {}));
    }
    if (path === "/api/admin/coupons" && method === "POST") {
      return jsonResponse(await client.mutation(api.admin.saveCoupon, {
        code: String(data.code || ""), description: String(data.description || ""),
        discount_type: String(data.discount_type || "percent") as "percent" | "flat",
        value: Number(data.value), expires_at: typeof data.expires_at === "string" ? data.expires_at : null,
      }));
    }
    const couponMatch = path.match(/^\/api\/admin\/coupons\/(\d+)(?:\/(toggle))?$/);
    if (couponMatch && couponMatch[2] === "toggle" && method === "POST") {
      return jsonResponse(await client.mutation(api.admin.toggleCoupon, { id: Number(couponMatch[1]) }));
    }
    if (couponMatch && !couponMatch[2] && method === "DELETE") {
      return jsonResponse(await client.mutation(api.admin.deleteCoupon, { id: Number(couponMatch[1]) }));
    }
    if (path === "/api/admin/team" && method === "GET") {
      return jsonResponse(await client.query(api.admin.listTeam, {}));
    }
    if (path === "/api/admin/team" && method === "POST") {
      const photoStorageId = await uploadAdminImage(client, data.photo);
      return jsonResponse(await client.mutation(api.admin.saveTeamMember, {
        name: String(data.name || ""), role: String(data.role || ""),
        avatar: String(data.avatar || "👤"), photoStorageId: photoStorageId as never,
      }));
    }
    const teamMatch = path.match(/^\/api\/admin\/team\/(\d+)$/);
    if (teamMatch && method === "PUT") {
      const photoStorageId = await uploadAdminImage(client, data.photo);
      return jsonResponse(await client.mutation(api.admin.saveTeamMember, {
        id: Number(teamMatch[1]), name: String(data.name || ""), role: String(data.role || ""),
        avatar: String(data.avatar || "👤"), photoStorageId: photoStorageId as never,
      }));
    }
    if (teamMatch && method === "DELETE") {
      return jsonResponse(await client.mutation(api.admin.deleteTeamMember, { id: Number(teamMatch[1]) }));
    }
    if (path === "/api/admin/content" && method === "GET") {
      return jsonResponse(await client.query(api.public.getSiteContent, {}));
    }
    if (path === "/api/admin/content" && method === "POST") {
      const values = Object.fromEntries(Object.entries(data).map(([key, value]) => [key, String(value ?? "")]));
      return jsonResponse(await client.mutation(api.admin.saveContent, { values }));
    }
    if (path === "/api/delivery/login" && method === "POST") {
      const session = await client.mutation(api.delivery.login, {
        name: String(data.name || ""), phone: String(data.phone || ""), password: String(data.password || ""),
      });
      sessionStorage.setItem("surenDeliveryToken", session.token);
      return jsonResponse({ name: session.name, expiresAt: session.expiresAt });
    }
    if (path === "/api/delivery/logout" && method === "POST") {
      const token = sessionStorage.getItem("surenDeliveryToken") || "";
      try {
        await client.mutation(api.delivery.revokeSession, { token });
      } finally {
        sessionStorage.removeItem("surenDeliveryToken");
      }
      return jsonResponse({ ok: true });
    }
    if (path === "/api/delivery/orders" && method === "GET") {
      const token = sessionStorage.getItem("surenDeliveryToken") || "";
      return jsonResponse(await client.query(api.delivery.listOrders, { token }));
    }
    const deliveryOrderMatch = path.match(/^\/api\/delivery\/orders\/(\d+)(?:\/(assign|deliver))?$/);
    if (deliveryOrderMatch && deliveryOrderMatch[2] === "assign" && method === "POST") {
      return jsonResponse(await client.mutation(api.admin.assignDeliveryPerson, {
        orderId: Number(deliveryOrderMatch[1]), deliveryPersonId: Number(data.delivery_person_id),
      }));
    }
    if (deliveryOrderMatch && deliveryOrderMatch[2] === "deliver" && method === "POST") {
      return jsonResponse(await client.mutation(api.delivery.markDelivered, {
        id: Number(deliveryOrderMatch[1]), codCollected: Boolean(data.cod_collected),
        token: sessionStorage.getItem("surenDeliveryToken") || "",
      }));
    }
    if (deliveryOrderMatch && !deliveryOrderMatch[2] && method === "GET") {
      return jsonResponse(await client.query(api.delivery.getOrder, {
        id: Number(deliveryOrderMatch[1]), token: sessionStorage.getItem("surenDeliveryToken") || "",
      }));
    }
    if (path === "/api/admin/orders" && method === "GET") {
      const status = url.searchParams.get("status") || undefined;
      const result = await client.query(api.admin.listOrders, {
        page: Number(url.searchParams.get("page") || "1"),
        status: status as "pending" | "accepted" | "preparing" | "ready" | "delivered" | "rejected" | undefined,
      });
      return jsonResponse(result.orders, 200, { "X-Has-More": String(result.hasMore) });
    }
    const statusMatch = path.match(/^\/api\/admin\/orders\/(\d+)\/status$/);
    if (statusMatch && method === "POST") {
      return jsonResponse(await client.mutation(api.admin.updateOrderStatus, {
        id: Number(statusMatch[1]),
        status: String(data.status || "") as "pending" | "accepted" | "preparing" | "ready" | "delivered" | "rejected",
        quote_total: data.quote_total === undefined ? undefined : Number(data.quote_total),
        cod_collected: Boolean(data.cod_collected),
      }));
    }
    if (path === "/api/admin/seed" && method === "POST") {
      return jsonResponse(await client.mutation(api.admin.seedCatalog, { payload: data }));
    }
    if (path === "/api/checkout" && method === "POST") {
      const action = String(data.action || "");
      const idempotencyKey = request?.headers.get("Idempotency-Key") || new Headers(init?.headers).get("Idempotency-Key") || "";
      if (action === "create_payment") {
        return jsonResponse(await client.action(api.payments.createPaymentOrder, { orderNumber: String(data.order_number || "") }));
      }
      if (action === "verify_payment") {
        return jsonResponse(await client.action(api.payments.verifyPayment, {
          orderNumber: String(data.order_number || ""),
          razorpayOrderId: String(data.razorpay_order_id || ""),
          razorpayPaymentId: String(data.razorpay_payment_id || ""),
          razorpaySignature: String(data.razorpay_signature || ""),
        }));
      }
      if (action === "confirm_cake_quote") {
        return jsonResponse(await client.mutation(api.checkout.confirmCakeQuote, { orderNumber: String(data.order_number || "") }));
      }
      if (action === "custom_cake_request") {
        const referenceImageId = await uploadCakeReference(client, data.reference_image);
        return jsonResponse(await client.mutation(api.checkout.createCakeRequest, {
          description: String(data.description || ""),
          required_date: String(data.required_date || ""),
          payment_method: String(data.payment_method || "cod") as "online" | "cod",
          address_id: Number(data.address_id),
          idempotency_key: idempotencyKey,
          reference_image_id: referenceImageId as never,
        }));
      }
      const result = await client.mutation(api.checkout.createOrder, {
        items: (Array.isArray(data.items) ? data.items : []).map((row) => {
          const item = row as Record<string, unknown>;
          return {
            item_id: Number(item.item_id),
            size_id: item.size_id === null || item.size_id === undefined ? null : Number(item.size_id),
            addon_ids: Array.isArray(item.addon_ids) ? item.addon_ids.map(Number) : [],
            quantity: Number(item.quantity ?? item.qty),
          };
        }),
        channel: String(data.channel || "cod") as "online" | "cod" | "whatsapp",
        coupon_code: typeof data.coupon_code === "string" ? data.coupon_code : undefined,
        address_id: Number(data.address_id),
        idempotency_key: idempotencyKey,
      });
      return jsonResponse(result);
    }
    throw new Error("This operation has not been migrated to the Convex staging backend yet.");
  } catch (error) {
    if (!deploymentUrl) return jsonResponse({ ok: false, error: initError || "Staging data services are not configured yet." }, 503);
    return errorResponse(error, path);
  }
}

function attachRuntimeForms() {
  const widget = document.getElementById("clerk-auth-widget");
  if (widget && !config.clerkPublishableKey) {
    renderSetupMessage(widget, "Staging sign-in will be enabled when the Clerk development keys are added.");
  }
  const googleButton = document.getElementById("google-signin-button") as HTMLButtonElement | null;
  if (googleButton && !config.clerkPublishableKey) {
    googleButton.disabled = true;
    const status = document.getElementById("customer-auth-status");
    if (status) {
      status.textContent = "Google sign-in is not configured. Please try again later.";
      status.hidden = false;
    }
  }
  googleButton?.addEventListener("click", async () => {
    const status = document.getElementById("customer-auth-status");
    googleButton.disabled = true;
    if (status) status.hidden = true;
    try {
      await ready;
      if (!clerk?.client) throw new Error("Google sign-in is not configured. Please try again later.");
      await clerk.client.signIn.authenticateWithRedirect({
        strategy: "oauth_google",
        redirectUrl: `${window.location.origin}/sso-callback`,
        redirectUrlComplete: `${window.location.origin}/account`,
      });
    } catch (error) {
      if (status) {
        status.textContent = error instanceof Error ? error.message : "Google sign-in could not be started.";
        status.hidden = false;
      }
      googleButton.disabled = false;
    }
  });
  const bootstrapForm = document.getElementById("admin-bootstrap-form");
  bootstrapForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = document.getElementById("admin-bootstrap-status");
    const tokenInput = document.getElementById("admin-bootstrap-token") as HTMLInputElement | null;
    if (status) status.textContent = "Setting up administrator access…";
    try {
      const client = await getClient();
      await client.action(api.admin.bootstrapMyAdmin, { bootstrapToken: tokenInput?.value || "" });
      window.location.assign("/admin");
    } catch (error) {
      if (status) status.textContent = error instanceof Error ? error.message : "Administrator setup failed.";
    }
  });
  const path = window.location.pathname.replace(/\/$/, "");
  const isAdminPage = path === "/admin" || path === "/admin/login";
  document.getElementById("admin-signout")?.addEventListener("click", async () => {
    await clerk?.signOut();
    window.location.reload();
  });
  if (isAdminPage) {
    void (async () => {
      await ready;
      if (!clerk?.isSignedIn) {
        if (path === "/admin") window.location.replace("/admin/login");
        return;
      }
      try {
        const client = await getClient();
        const access = await client.mutation(api.admin.resolveMyAdmin, {});
        document.body.dataset.adminRole = access.role;
        const isSuperAdmin = access.role === "super_admin";
        document.querySelectorAll<HTMLElement>("[data-super-admin-only]").forEach((element) => {
          element.hidden = !isSuperAdmin;
        });
        const roleLabel = document.querySelector(".sb-role");
        if (roleLabel) roleLabel.textContent = isSuperAdmin ? "Super Admin" : "Admin";
        const adminName = document.querySelector(".sb-name");
        if (adminName && access.email) adminName.textContent = access.email;
        if (path === "/admin/login") window.location.replace("/admin");
      } catch {
        if (path === "/admin") window.location.replace("/admin/login");
        else {
          const panel = document.getElementById("admin-bootstrap-panel");
          const widget = document.getElementById("clerk-auth-widget");
          if (panel && clerk?.isSignedIn) {
            panel.hidden = false;
            if (widget) widget.hidden = true;
          }
          const signout = document.getElementById("admin-signout");
          if (signout) signout.hidden = false;
          const status = document.getElementById("admin-access-status");
          if (status) status.textContent = "This Clerk account is not authorized for the admin dashboard.";
        }
      }
    })();
  }
}

if (document.readyState === "loading") window.addEventListener("DOMContentLoaded", attachRuntimeForms, { once: true });
else attachRuntimeForms();

(window as Window & { __SUREN_HANDLE_API__?: typeof handleApi }).__SUREN_HANDLE_API__ = handleApi;
