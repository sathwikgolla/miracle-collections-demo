import type { CartItem, Product } from "@/lib/types";

export function boutiquePath(slug?: string) {
  return slug ? `/boutique/${encodeURIComponent(slug)}` : "/boutique";
}

export function boutiqueSelection(product: Product, color?: string, size?: string) {
  const variants = product.variants ?? [];
  const wantedColor = color?.trim() || undefined;
  const wantedSize = size?.trim() || undefined;
  const matches = variants.filter(
    (v) =>
      (v.color?.trim() || undefined) === wantedColor &&
      (v.size?.trim() || undefined) === wantedSize
  );
  const colors = product.colors ?? [];
  const sizes = product.sizes ?? [];
  const valid = variants.length
    ? matches.length === 1
    : (wantedColor ? colors.includes(wantedColor) : colors.length === 0) &&
      (wantedSize ? sizes.includes(wantedSize) : sizes.length === 0);
  return {
    stock: valid ? matches[0]?.stock ?? product.stock : 0,
    price: Number(matches[0]?.priceOverride ?? product.price),
  };
}

export function cartProduct(item: CartItem, regular: Product[]) {
  if (!item.boutique) return regular.find((p) => p.id === item.productId);
  const product = item.boutiqueProduct;
  if (product) return { ...product, ...boutiqueSelection(product, item.color, item.size) };
}
