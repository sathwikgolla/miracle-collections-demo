import "server-only";

import { adminSupabase } from "./admin";
import type { AdminBoutique } from "@/lib/adminTypes";

/**
 * Server-only Boutique account storage.
 *
 * Only ever called behind `requireAdmin()` (server actions) or from the
 * already-authorized /admin server layout. The service-role client bypasses RLS
 * on `public.boutiques`, which has no anon/authenticated policies.
 *
 * Passwords are NEVER stored here: the plaintext password is handed straight to
 * Supabase Auth's admin API (`auth.admin.createUser`) inside the create action
 * and is never written to a table, log or later read response.
 */

interface BoutiqueRow {
  id: string;
  name: string;
  owner_name: string;
  email: string;
  phone: string;
  address: string;
  pincode: string;
  delivery_address: string;
  created_at: string;
}

function mapBoutique(row: BoutiqueRow): AdminBoutique {
  return {
    id: row.id,
    name: row.name,
    ownerName: row.owner_name,
    email: row.email,
    phone: row.phone,
    address: row.address,
    pincode: row.pincode,
    deliveryAddress: row.delivery_address,
    createdAt: row.created_at,
  };
}

export async function listBoutiques(): Promise<AdminBoutique[]> {
  const { data, error } = await adminSupabase
    .from("boutiques")
    .select(
      "id, name, owner_name, email, phone, address, pincode, delivery_address, created_at"
    )
    .order("created_at", { ascending: false });

  if (error) {
    console.error("Unable to load Boutiques:", error.message);
    return [];
  }

  return (data ?? []).map(mapBoutique);
}

/**
 * Create the real auth account, elevate its profile to `boutique_owner` and
 * store the Boutique details. Any failure after the auth account exists rolls
 * the account back so no orphan login is left behind.
 *
 * Returns the stored Boutique (never the password) or an error message.
 */
export async function createBoutiqueAccount(input: {
  name: string;
  ownerName: string;
  email: string;
  password: string;
  address: string;
  phone: string;
  pincode: string;
  deliveryAddress: string;
}): Promise<{ boutique: AdminBoutique } | { error: string; status: number }> {
  const email = input.email.trim().toLowerCase();

  const { data: existingProfile } = await adminSupabase
    .from("profiles")
    .select("id")
    .ilike("email", email)
    .maybeSingle();
  if (existingProfile) {
    return { error: "An account with this email address already exists.", status: 400 };
  }

  const { data: created, error: createError } = await adminSupabase.auth.admin.createUser({
    email,
    password: input.password,
    email_confirm: true,
    user_metadata: { name: input.ownerName, mobile: input.phone },
  });

  if (createError || !created?.user) {
    const message = (createError?.message ?? "").toLowerCase();
    if (message.includes("already") || message.includes("exists")) {
      return { error: "An account with this email address already exists.", status: 400 };
    }
    console.error("Unable to create Boutique auth account:", createError?.message ?? "unknown error");
    return { error: "Could not create the Boutique account. Please try again.", status: 500 };
  }

  const ownerId = created.user.id;

  // The signup trigger creates a 'customer' profile; replace it with the
  // dedicated Boutique owner role. This is the ONLY place that role is set and
  // it is done with the service-role client — never from client input.
  const { error: profileError } = await adminSupabase.from("profiles").upsert(
    {
      id: ownerId,
      name: input.ownerName,
      email,
      mobile: input.phone,
      role: "boutique_owner",
      status: "active",
    },
    { onConflict: "id" }
  );

  if (profileError) {
    await adminSupabase.auth.admin.deleteUser(ownerId);
    console.error("Unable to set Boutique owner role:", profileError.message);
    return { error: "Could not create the Boutique account. Please try again.", status: 500 };
  }

  const { data, error } = await adminSupabase
    .from("boutiques")
    .insert({
      name: input.name,
      owner_name: input.ownerName,
      email,
      phone: input.phone,
      address: input.address,
      pincode: input.pincode,
      delivery_address: input.deliveryAddress,
      owner_id: ownerId,
    })
    .select(
      "id, name, owner_name, email, phone, address, pincode, delivery_address, created_at"
    )
    .single();

  if (error || !data) {
    // Roll the auth account back so a failed save never leaves a login that is
    // not attached to a Boutique.
    await adminSupabase.auth.admin.deleteUser(ownerId);
    console.error("Unable to save Boutique details:", error?.message ?? "unknown error");
    return { error: "Could not save the Boutique details. Please try again.", status: 500 };
  }

  return { boutique: mapBoutique(data as BoutiqueRow) };
}
