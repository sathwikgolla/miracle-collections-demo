import { supabase } from './client';
import { transformProduct } from './productMapper';
import { boutiqueSelection } from '@/lib/boutique';
import type { Product, CartItem } from '@/lib/types';

/**
 * Get user's cart
 */
export async function getCart(userId: string): Promise<CartItem[]> {
  try {
    const { data, error } = await supabase
      .from('cart_items')
      // One shared cart for every storefront. The embedded product tells us
      // whether a line is a Boutique piece; the public product columns are
      // still protected by the products RLS policy.
      .select('id, user_id, product_id, quantity, color, size, boutique_product:products(*, product_variants(*))')
      .eq('user_id', userId);

    if (error) throw error;

    return data.map(transformCartItem);
  } catch (error) {
    return [];
  }
}

/**
 * Add item to cart
 */
export async function addToCart(
  userId: string,
  item: Omit<CartItem, 'key'>
): Promise<CartItem | null> {
  try {
    const { data, error } = await supabase
      .from('cart_items')
      .upsert({
        user_id: userId,
        product_id: item.productId,
        quantity: item.qty,
        color: item.color,
        size: item.size,
      })
      .select('id, user_id, product_id, quantity, color, size')
      .single();

    if (error) throw error;

    return transformCartItem(data);
  } catch (error) {
    return null;
  }
}

/** Add a validated selection to the same cart, returning its database row identity. */
export async function addBoutiqueCartItem(product: Product, qty: number, color?: string, size?: string) {
  const { data, error } = await supabase.rpc('add_boutique_cart_item', {
    p_product_id: product.id, p_quantity: qty, p_color: color ?? null, p_size: size ?? null,
    p_expected_price: boutiqueSelection(product, color, size).price,
  });
  if (error) {
    if (error.message.includes('unauthenticated')) throw new Error("Please sign in again to add Boutique pieces.");
    if (error.message.includes('cart_quantity_limit')) throw new Error("A cart selection can contain up to 10 pieces.");
    if (error.message.includes('insufficient_stock')) throw new Error("There isn't enough stock for this quantity.");
    if (error.message.includes('boutique_price_changed')) throw new Error("The price changed. Please review the updated selection.");
    if (/invalid_variant|product_unavailable/.test(error.message)) throw new Error("This selection is no longer available.");
    throw new Error("Couldn't add this item. Please try again.");
  }
  const row = (Array.isArray(data) ? data[0] : data) as CartItemRow | null | undefined;
  if (!row) throw new Error("Couldn't add this item. Please try again.");
  return {
    ...transformCartItem(row),
    boutique: true,
    boutiqueProduct: product,
  };
}

/**
 * Update cart item quantity
 */
export async function updateCartItem(
  userId: string,
  productId: string,
  quantity: number,
  color?: string,
  size?: string
): Promise<boolean> {
  try {
    // Variant columns are NULL for plain products. `.eq(col, null)` compiles
    // to `col = 'null'`, which never matches a NULL column — so a NULL variant
    // must be filtered with `.is(col, null)` or the update matches 0 rows and
    // silently "succeeds".
    let query = supabase
      .from('cart_items')
      .update({ quantity })
      .eq('user_id', userId)
      .eq('product_id', productId);
    query = color == null ? query.is('color', null) : query.eq('color', color);
    query = size == null ? query.is('size', null) : query.eq('size', size);

    const { error } = await query;
    if (error) throw error;

    return true;
  } catch (error) {
    return false;
  }
}

/**
 * Remove item from cart
 */
export async function removeFromCart(
  userId: string,
  productId: string,
  color?: string,
  size?: string
): Promise<boolean> {
  try {
    // Same NULL-variant rule as updateCartItem: `.eq(col, null)` would match
    // nothing, the DELETE would succeed without removing the row, and the
    // deleted item would reappear on the next page load. Ownership is always
    // constrained to the caller's own user_id (RLS mirrors this server-side).
    let query = supabase
      .from('cart_items')
      .delete()
      .eq('user_id', userId)
      .eq('product_id', productId);
    query = color == null ? query.is('color', null) : query.eq('color', color);
    query = size == null ? query.is('size', null) : query.eq('size', size);

    const { error } = await query;
    if (error) throw error;

    return true;
  } catch (error) {
    return false;
  }
}

/**
 * Clear cart
 */
export async function clearCart(userId: string): Promise<boolean> {
  try {
    const { error } = await supabase
      .from('cart_items')
      .delete()
      .eq('user_id', userId);

    if (error) throw error;

    return true;
  } catch (error) {
    return false;
  }
}

interface CartItemRow {
  id: string;
  product_id: string;
  quantity: number;
  color: string | null;
  size: string | null;
  boutique?: boolean;
  boutique_product?: unknown;
}

/**
 * Transform database cart item to app cart item format
 */
function transformCartItem(data: CartItemRow): CartItem {
  // The cart -> products relationship is many-to-one, but the untyped client
  // can describe the embed as an array. Accept either shape so the shared cart
  // never loses a line because of response typing.
  const rawProduct = Array.isArray(data.boutique_product)
    ? data.boutique_product[0]
    : data.boutique_product;
  const boutiqueProduct = rawProduct ? transformProduct(rawProduct) : undefined;
  return {
    key: data.id,
    // `add_boutique_cart_item` returns a bare cart row (no embed), so it sets
    // this flag explicitly; `getCart` derives it from the embedded product.
    boutique: data.boutique === true || boutiqueProduct?.storefront === 'boutique',
    boutiqueProduct,
    productId: data.product_id,
    qty: data.quantity,
    color: data.color ?? undefined,
    size: data.size ?? undefined,
  };
}
