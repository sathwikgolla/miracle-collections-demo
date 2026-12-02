"use client";

import Link from "next/link";
import { Heart, Trash2 } from "lucide-react";
import { cartProduct, boutiquePath } from "@/lib/boutique";
import type { CartItem as CartItemType } from "@/lib/types";
import { useStore } from "@/context/StoreContext";
import { QuantitySelector } from "@/components/product/QuantitySelector";
import { PriceDisplay } from "@/components/ui/PriceDisplay";
import { handleImageError } from "@/lib/utils";

export function CartItem({ item }: { item: CartItemType }) {
  const { updateQty, removeFromCart, moveToWishlist, products, loading } = useStore();
  const product = cartProduct(item, products);
  // The catalog is still loading: don't claim the line is unavailable yet.
  if (!product && loading) {
    return (
      <div className="flex animate-pulse items-center gap-3 p-4">
        <div className="h-20 w-20 shrink-0 rounded-md bg-neutral-100" />
        <div className="flex-1 space-y-2">
          <div className="h-3 w-2/3 rounded bg-neutral-100" />
          <div className="h-3 w-1/3 rounded bg-neutral-100" />
        </div>
      </div>
    );
  }
  // A line whose product is missing (deleted, unpublished, or hidden from the
  // current session) must stay visible and removable instead of silently
  // disappearing from the shared cart.
  if (!product) return (
    <div className="flex items-center justify-between gap-3 p-4 text-sm text-neutral-600">
      <span>This item is no longer available.</span>
      <button
        onClick={() => removeFromCart(item.key)}
        className="shrink-0 font-semibold text-black underline"
      >
        Remove
      </button>
    </div>
  );

  const lineTotal = product.price * item.qty;

  return (
    <div className="flex gap-3 p-3 sm:gap-4 sm:p-4">
      <Link
        href={item.boutique ? boutiquePath(product.slug) : `/product/${product.slug}`}
        className="h-20 w-20 sm:h-24 sm:w-24 shrink-0 overflow-hidden rounded-md border border-neutral-200 bg-white"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={product.images[0]}
          alt={product.name}
          loading="lazy"
          decoding="async"
          onError={handleImageError}
          className="h-full w-full object-cover"
        />
      </Link>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-col xs:flex-row xs:items-start justify-between gap-1 xs:gap-2">
          <div className="min-w-0">
            <Link
              href={item.boutique ? boutiquePath(product.slug) : `/product/${product.slug}`}
              className="line-clamp-2 text-sm font-semibold text-black hover:underline"
            >
              {product.name}
            </Link>
            <p className="mt-0.5 text-xs text-neutral-500">{product.brand}</p>
            {(item.color || item.size) && (
              <p className="mt-0.5 text-xs text-neutral-500">
                {[item.color, item.size].filter(Boolean).join(" · ")}
              </p>
            )}
          </div>
          <PriceDisplay price={lineTotal} mrp={product.mrp * item.qty} size="sm" />
        </div>

        <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-3">
          <QuantitySelector
            size="sm"
            max={item.boutique ? Math.min(10, product.stock) : undefined}
            value={item.qty}
            onChange={(q) => updateQty(item.key, q)}
          />
          <div className="flex items-center gap-1">
            {!item.boutique && <button
              onClick={() => moveToWishlist(item.key)}
              className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold text-neutral-600 hover:bg-neutral-100 hover:text-black"
            >
              <Heart size={14} /> Save for later
            </button>}
            <button
              onClick={() => removeFromCart(item.key)}
              aria-label="Remove item"
              className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold text-neutral-600 hover:bg-red-50 hover:text-red-600"
            >
              <Trash2 size={14} /> Remove
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}