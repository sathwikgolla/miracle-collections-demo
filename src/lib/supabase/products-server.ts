import 'server-only';
import { redirect } from 'next/navigation';
import { boutiquePath } from '@/lib/boutique';

import { createClient } from './server';
import { transformProduct } from './productMapper';
import type { Product } from '@/lib/types';

/**
 * Server-side product reads used by Server Components (e.g. the product detail
 * page and its metadata). Uses the cookie-aware server client so no
 * browser-only client is evaluated during SSR.
 */
export async function getProductBySlug(slug: string): Promise<Product | null> {
  try {
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('products')
      .select(`
        *,
        product_variants (*)
      `)
      .eq('storefront', 'regular')
      .eq('slug', slug)
      .single();

    if (error) throw error;

    return transformProduct(data);
  } catch (error) {
    console.error('Error fetching product by slug:', error);
    return null;
  }
}

export async function getBoutiqueProducts(slug?: string): Promise<Product[]> {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user || user.is_anonymous) redirect(`/login?next=${encodeURIComponent(boutiquePath(slug))}`);
  let query = client.from('products').select('*, product_variants(*)')
    .eq('storefront', 'boutique').eq('status', 'live');
  if (slug !== undefined) query = query.eq('slug', slug);
  const { data, error } = await query.order('created_at', { ascending: false });
  if (error) throw error;
  return data.map(transformProduct);
}
