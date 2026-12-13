import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { sha256 } from "./passwords";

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
  const assignment = await ctx.db
    .query("adminRoleAssignments")
    .withIndex("by_authSubject", (q) => q.eq("authSubject", identity.subject))
    .unique();
  if (assignment) {
    if (!assignment.active || !allowed.includes(assignment.role)) {
      throw new ConvexError("Admin access is required.");
    }
    return {
      identity,
      admin: {
        authSubject: identity.subject,
        username: assignment.email,
        role: assignment.role,
        active: assignment.active,
      },
    };
  }
  const email = (identity as typeof identity & { email?: string }).email?.trim().toLowerCase();
  if (email) {
    const emailAssignment = await ctx.db.query("adminRoleAssignments")
      .withIndex("by_email", (q) => q.eq("email", email)).unique();
    if (emailAssignment) throw new ConvexError("Admin access is required.");
  }
  const admin = await ctx.db
    .query("admins")
    .withIndex("by_authSubject", (q) => q.eq("authSubject", identity.subject))
    .unique();
  if (!admin?.active || !allowed.includes(admin.role)) {
    throw new ConvexError("Admin access is required.");
  }
  return { identity, admin };
}

export async function requireDeliverySession(ctx: Ctx, token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) throw new ConvexError("Delivery session is unavailable.");
  const tokenHash = await sha256(token);
  const session = await ctx.db
    .query("deliverySessions")
    .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
    .unique();
  if (!session || !session.active || session.revokedAt !== undefined || session.expiresAt <= Date.now()) {
    throw new ConvexError("Delivery session is unavailable.");
  }
  const deliveryPerson = await ctx.db.get(session.deliveryPersonId);
  if (!deliveryPerson?.active || !deliveryPerson.passwordHash || !deliveryPerson.passwordSalt) {
    throw new ConvexError("Delivery session is unavailable.");
  }
  return { session, deliveryPerson };
}
