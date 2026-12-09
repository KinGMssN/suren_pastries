import { mutation } from "./_generated/server";
import { requireAdmin, requireCustomer } from "./authz";

export const generateCakeReferenceUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    await requireCustomer(ctx);
    return await ctx.storage.generateUploadUrl();
  },
});

export const generateAdminUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx, ["super_admin", "menu_admin"]);
    return await ctx.storage.generateUploadUrl();
  },
});
