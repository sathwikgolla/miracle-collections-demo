import { PackageSearch } from "lucide-react";
import { ProductGrid } from "@/components/product/ProductGrid";
import { EmptyState } from "@/components/ui/EmptyState";
import { getBoutiqueProducts } from "@/lib/supabase/products-server";

export const metadata = { title: "Boutique" };

export default async function BoutiquePage() {
  const products = await getBoutiqueProducts();
  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <h1 className="mb-5 text-xl font-extrabold text-black sm:text-2xl">Boutique</h1>
      {products.length ? <ProductGrid products={products} /> :
        <EmptyState icon={PackageSearch} title="No Boutique pieces yet" description="Check back for new arrivals." />}
    </main>
  );
}
