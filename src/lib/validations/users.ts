import { z } from "zod";
import { email, optionalPhone, paginationQuery, requiredText, uuid } from "./common";
import { password } from "./auth";

export const createUserSchema = z.object({
  fullName: requiredText(120, "Full name"),
  email,
  phone: optionalPhone,
  roleId: uuid,
  password,
});

export const updateUserSchema = z.object({
  fullName: requiredText(120, "Full name"),
  email,
  phone: optionalPhone,
  roleId: uuid,
});

export const setUserActiveSchema = z.object({ isActive: z.boolean() });

export const setUserPasswordSchema = z.object({ password });

export const updateOwnProfileSchema = z.object({
  fullName: requiredText(120, "Full name"),
  phone: optionalPhone,
});

export const userListQuery = paginationQuery.extend({
  roleId: uuid.optional(),
  status: z.enum(["active", "inactive", "all"]).default("all"),
});

export const rolePermissionsSchema = z.object({
  permissions: z.array(z.string().max(100)).max(200),
});

export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
export type UserListQuery = z.infer<typeof userListQuery>;
