import { notFound } from "next/navigation";
import { ProductDetailClient } from "@/components/product/ProductDetailClient";
import { getBoutiqueProducts } from "@/lib/supabase/products-server";

export default async function BoutiqueProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [product] = await getBoutiqueProducts(slug);
  if (!product) notFound();
  return <ProductDetailClient key={product.id} product={product} />;
}
