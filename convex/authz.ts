import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "./_generated/server";

type Ctx = QueryCtx | MutationCtx;
export type AdminRole = "super_admin" | "menu_admin";

export function isCompleteCustomerProfile(customer: { name: string; phone: string; email?: string }) {
  const name = customer.name.trim();
  return name.length >= 2 && name.length <= 120 && /\p{L}/u.test(name) &&
    /^\d{10}$/.test(customer.phone) &&
    Boolean(customer.email && customer.email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email));
}

export async function requireIdentity(ctx: Ctx) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity?.subject) throw new ConvexError("Authentication required.");
  return identity;
}

export async function requireCustomer(ctx: Ctx) {
  const identity = await requireIdentity(ctx);
  const customer = await ctx.db
    .query("customers")
    .withIndex("by_authSubject", (q) => q.eq("authSubject", identity.subject))
    .unique();
  if (!customer?.active || !isCompleteCustomerProfile(customer)) {
    throw new ConvexError("Customer access is unavailable.");
  }
  return { identity, customer };
}

export async function requireAdmin(ctx: Ctx, allowed: AdminRole[] = ["super_admin"]) {
  const identity = await requireIdentity(ctx);
  const admin = await ctx.db
    .query("admins")
    .withIndex("by_authSubject", (q) => q.eq("authSubject", identity.subject))
    .unique();
  if (!admin?.active || !allowed.includes(admin.role)) {
    throw new ConvexError("Admin access is required.");
  }
  return { identity, admin };
}

export async function requireDeliveryPerson(ctx: Ctx) {
  const identity = await requireIdentity(ctx);
  const deliveryPerson = await ctx.db
    .query("deliveryPeople")
    .withIndex("by_authSubject", (q) => q.eq("authSubject", identity.subject))
    .unique();
  if (!deliveryPerson?.active) {
    throw new ConvexError("Delivery access is unavailable.");
  }
  return { identity, deliveryPerson };
}
