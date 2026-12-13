import { ConvexError, v } from "convex/values";
import { internalQuery } from "./_generated/server";

export const getCakeReferenceAccess = internalQuery({
  args: { orderNumber: v.string(), authSubject: v.string() },
  handler: async (ctx, args) => {
    const order = await ctx.db.query("orders")
      .withIndex("by_orderNumber", (q) => q.eq("orderNumber", args.orderNumber.trim().toUpperCase())).unique();
    if (!order) throw new ConvexError("Reference photo not found.");
    const [customer, admin, assignedAdmin] = await Promise.all([
      ctx.db.query("customers").withIndex("by_authSubject", (q) => q.eq("authSubject", args.authSubject)).unique(),
      ctx.db.query("admins").withIndex("by_authSubject", (q) => q.eq("authSubject", args.authSubject)).unique(),
      ctx.db.query("adminRoleAssignments").withIndex("by_authSubject", (q) => q.eq("authSubject", args.authSubject)).unique(),
    ]);
    const isOwner = customer?.active && customer._id === order.customerId;
    const isAdmin = assignedAdmin ? assignedAdmin.active : admin?.active === true;
    if (!isOwner && !isAdmin) throw new ConvexError("Reference photo not found.");
    if (!order.customCakeReferenceStorageId) throw new ConvexError("Reference photo not found.");
    return { storageId: order.customCakeReferenceStorageId };
  },
});
