import { z } from "zod";
import { email, optionalPhone, optionalText, paginationQuery, requiredText, uuid } from "./common";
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

/** A role's name and what it is for. Names are unique ignoring case and spacing. */
export const roleDetailsSchema = z.object({
  name: requiredText(60, "Role name"),
  description: optionalText(200),
});

/** A new role: its details and the permissions it starts with (often copied from another role). */
export const createRoleSchema = roleDetailsSchema.extend({
  permissions: z.array(z.string().max(100)).max(200).default([]),
});

export type RoleDetailsInput = z.infer<typeof roleDetailsSchema>;
export type CreateRoleInput = z.infer<typeof createRoleSchema>;

export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
export type UserListQuery = z.infer<typeof userListQuery>;
