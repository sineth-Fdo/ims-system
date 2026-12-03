import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { ConflictError, AppError } from "@/lib/errors";

/**
 * Operations on Supabase Auth accounts that need admin rights. Kept behind an interface so
 * services can be tested with a fake, and so the rest of the code never touches the secret-key client.
 */
export interface AuthAdminGateway {
  createUser(input: { email: string; password: string; fullName: string }): Promise<{ id: string }>;
  deleteUser(id: string): Promise<void>;
  setPassword(id: string, password: string): Promise<void>;
  /** Banned users cannot sign in or refresh their session. */
  setBanned(id: string, banned: boolean): Promise<void>;
  updateEmail(id: string, email: string): Promise<void>;
}

// About 100 years: Supabase's way to ban "indefinitely".
const BAN_FOREVER = "876000h";

function fail(action: string, error: { message: string; status?: number; code?: string }): never {
  const msg = error.message ?? "Unknown error";
  if (error.code === "email_exists" || /already (been )?registered|already exists/i.test(msg)) {
    throw new ConflictError("A user with this email already exists.");
  }
  if (error.code === "weak_password" || /^password should/i.test(msg)) {
    throw new AppError(422, "WEAK_PASSWORD", msg);
  }
  throw new AppError(502, "AUTH_PROVIDER_ERROR", `Could not ${action}: ${msg}`);
}

export const supabaseAuthAdmin: AuthAdminGateway = {
  async createUser({ email, password, fullName }) {
    const { data, error } = await supabaseAdmin().auth.admin.createUser({
      email,
      password,
      email_confirm: true, // the owner creates staff accounts directly; no confirmation email
      user_metadata: { full_name: fullName },
    });
    if (error || !data.user) fail("create the login account", error ?? { message: "No user returned" });
    return { id: data.user.id };
  },
  async deleteUser(id) {
    const { error } = await supabaseAdmin().auth.admin.deleteUser(id);
    if (error) fail("delete the login account", error);
  },
  async setPassword(id, password) {
    const { error } = await supabaseAdmin().auth.admin.updateUserById(id, { password });
    if (error) fail("set the password", error);
  },
  async setBanned(id, banned) {
    const { error } = await supabaseAdmin().auth.admin.updateUserById(id, {
      ban_duration: banned ? BAN_FOREVER : "none",
    });
    if (error) fail(banned ? "block the login" : "unblock the login", error);
  },
  async updateEmail(id, email) {
    const { error } = await supabaseAdmin().auth.admin.updateUserById(id, { email, email_confirm: true });
    if (error) fail("change the email", error);
  },
};
