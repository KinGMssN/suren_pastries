import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";

const http = httpRouter();

function privateImageCors(request: Request) {
  const origin = request.headers.get("Origin") || "";
  const allowedOrigin = process.env.STAGING_WEB_ORIGIN || "";
  if (!origin || origin !== allowedOrigin) return null;
  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization",
    "Access-Control-Max-Age": "600",
    "Vary": "Origin",
  };
}

async function hmacHex(secret: string, body: ArrayBuffer) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, body);
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function equalHex(expected: string, supplied: string) {
  if (!/^[0-9a-f]{64}$/i.test(supplied)) return false;
  let difference = 0;
  for (let i = 0; i < expected.length; i++) difference |= expected.charCodeAt(i) ^ supplied.toLowerCase().charCodeAt(i);
  return difference === 0;
}

http.route({
  path: "/payments/razorpay/webhook",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret) return new Response("Webhook is not configured.", { status: 503 });
    const body = await request.arrayBuffer();
    const suppliedSignature = request.headers.get("X-Razorpay-Signature") || "";
    const expectedSignature = await hmacHex(secret, body);
    if (!equalHex(expectedSignature, suppliedSignature)) return new Response("Invalid webhook signature.", { status: 400 });
    const eventId = request.headers.get("X-Razorpay-Event-Id") || "";
    if (!/^[A-Za-z0-9._:-]{1,120}$/.test(eventId)) return new Response("Invalid webhook event ID.", { status: 400 });
    let payload: Record<string, any>;
    try {
      payload = JSON.parse(new TextDecoder().decode(body));
    } catch {
      return new Response("Invalid webhook payload.", { status: 400 });
    }
    const eventType = String(payload.event || "");
    if (!["payment.captured", "payment.failed", "order.paid", "refund.processed"].includes(eventType)) {
      return new Response("Unsupported webhook event.", { status: 400 });
    }
    const payment = payload.payload?.payment?.entity || null;
    const providerOrder = payload.payload?.order?.entity || null;
    const refund = payload.payload?.refund?.entity || null;
    const providerOrderId = String(payment?.order_id || providerOrder?.id || "");
    const amount = Number(refund?.amount ?? payment?.amount ?? providerOrder?.amount_paid ?? providerOrder?.amount);
    const currency = String(refund?.currency || payment?.currency || providerOrder?.currency || "");
    const rawPaymentId = payment?.id || providerOrder?.payment_id || refund?.payment_id;
    const paymentId = rawPaymentId ? String(rawPaymentId) : undefined;
    const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", body))]
      .map((byte) => byte.toString(16).padStart(2, "0")).join("");
    const result = await ctx.runMutation(internal.payments.processWebhookEvent, {
      eventId,
      eventType,
      razorpayOrderId: providerOrderId || undefined,
      paymentId,
      amountPaise: Number.isFinite(amount) ? amount : undefined,
      currency: currency || undefined,
      digest,
    });
    return new Response(JSON.stringify({ ok: true, outcome: result.outcome }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }),
});

http.route({
  pathPrefix: "/private/cake-reference/",
  method: "OPTIONS",
  handler: httpAction(async (_ctx, request) => {
    const headers = privateImageCors(request);
    if (!headers) return new Response("Origin is not allowed.", { status: 403 });
    return new Response(null, { status: 204, headers });
  }),
});

http.route({
  pathPrefix: "/private/cake-reference/",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const cors = privateImageCors(request);
    if (request.headers.get("Origin") && !cors) return new Response("Origin is not allowed.", { status: 403 });
    const identity = await ctx.auth.getUserIdentity();
    if (!identity?.subject) return new Response("Sign in required.", { status: 401, headers: cors || {} });
    const orderNumber = decodeURIComponent(new URL(request.url).pathname.split("/").pop() || "");
    try {
      const file = await ctx.runQuery(internal.references.getCakeReferenceAccess, {
        orderNumber,
        authSubject: identity.subject,
      });
      const blob = await ctx.storage.get(file.storageId);
      if (!blob) return new Response("Reference photo not found.", { status: 404, headers: cors || {} });
      const contentType = ["image/jpeg", "image/png", "image/webp"].includes(blob.type) ? blob.type : "application/octet-stream";
      return new Response(blob, {
        status: 200,
        headers: {
          "Content-Type": contentType,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
          ...(cors || {}),
        },
      });
    } catch {
      return new Response("Reference photo not found.", { status: 404, headers: cors || {} });
    }
  }),
});

export default http;
