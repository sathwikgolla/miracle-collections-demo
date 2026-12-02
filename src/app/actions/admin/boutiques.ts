"use server";

import { revalidatePath } from "next/cache";
import { ADMIN_MESSAGES, type AdminActionResult } from "@/lib/adminActionResult";
import { requireAdmin } from "@/lib/supabase/require-admin";
import { createBoutiqueAccount, listBoutiques } from "@/lib/supabase/boutiques";
import type { AdminBoutique } from "@/lib/adminTypes";

/**
 * Boutique account management (main admin only).
 *
 * Both actions resolve the caller's role on the server with `requireAdmin()`
 * before touching the database with the service-role client. A Boutique owner
 * (role `boutique_owner`) therefore cannot list or create Boutique accounts.
 */

export interface CreateBoutiqueInput {
  name: string;
  ownerName: string;
  email: string;
  password: string;
  address: string;
  phone: string;
  pincode: string;
  deliveryAddress: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^[0-9]{10}$/;
const PINCODE_PATTERN = /^[1-9][0-9]{5}$/;

export async function adminListBoutiques(): Promise<AdminActionResult<AdminBoutique[]>> {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.failure;

  return { success: true, data: await listBoutiques() };
}

export async function adminCreateBoutique(
  input: CreateBoutiqueInput
): Promise<AdminActionResult<{ boutique: AdminBoutique }>> {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.failure;

  const name = (input.name ?? "").trim();
  const ownerName = (input.ownerName ?? "").trim();
  const email = (input.email ?? "").trim();
  const password = input.password ?? "";
  const address = (input.address ?? "").trim();
  const phone = (input.phone ?? "").trim();
  const pincode = (input.pincode ?? "").trim();
  const deliveryAddress = (input.deliveryAddress ?? "").trim();

  if (!name || !ownerName || !email || !password || !address || !phone || !pincode || !deliveryAddress) {
    return { success: false, status: 400, error: "All fields are required." };
  }
  if (!EMAIL_PATTERN.test(email)) {
    return { success: false, status: 400, error: "Enter a valid email address." };
  }
  if (password.length < 8) {
    return { success: false, status: 400, error: "Password must be at least 8 characters long." };
  }
  if (!PHONE_PATTERN.test(phone)) {
    return { success: false, status: 400, error: "Enter a valid 10-digit phone number." };
  }
  if (!PINCODE_PATTERN.test(pincode)) {
    return { success: false, status: 400, error: "Enter a valid 6-digit PIN code." };
  }

  try {
    const result = await createBoutiqueAccount({
      name,
      ownerName,
      email,
      password,
      address,
      phone,
      pincode,
      deliveryAddress,
    });

    if ("error" in result) {
      return { success: false, status: result.status, error: result.error };
    }

    revalidatePath("/admin/boutiques");
    revalidatePath("/admin/products");
    return { success: true, data: { boutique: result.boutique } };
  } catch (error) {
    // Never log the input: it contains the password.
    console.error("Error creating Boutique:", error instanceof Error ? error.message : "unknown error");
    return { success: false, status: 500, error: ADMIN_MESSAGES.failed };
  }
}
