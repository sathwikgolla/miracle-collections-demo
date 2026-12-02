import { BoutiqueManager } from "@/components/admin/BoutiqueManager";
import { listBoutiques } from "@/lib/supabase/boutiques";

/**
 * Admin → Boutique management.
 *
 * The /admin layout already verifies that the visitor is a signed-in admin
 * before this page renders, and every write runs through the admin-only
 * `adminCreateBoutique` server action.
 */
export default async function AdminBoutiquesPage() {
  const boutiques = await listBoutiques();
  return <BoutiqueManager initialBoutiques={boutiques} />;
}
