-- ============================================================================
-- BOUTIQUE ACCOUNTS
-- ============================================================================
-- Stores the Boutique owner accounts created by the main admin, plus the link
-- between a Boutique product and the Boutique it belongs to.
--
-- * No password column exists anywhere: the sign-in password lives only in
--   Supabase Auth (auth.users, managed by GoTrue) and is never stored, logged
--   or returned by any application table or read query.
-- * boutique owners get profiles.role = 'boutique_owner'. They are NOT admins:
--   /admin and every admin server action only accept role = 'admin'.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Boutique account details
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.boutiques (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name             text NOT NULL,
  owner_name       text NOT NULL,
  email            text NOT NULL,
  phone            text NOT NULL,
  address          text NOT NULL,
  pincode          text NOT NULL,
  delivery_address text NOT NULL,
  -- The real authentication account created for this Boutique. If that account
  -- is ever removed, the Boutique record is kept (owner_id becomes NULL).
  owner_id         uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

-- One Boutique per email address / per auth account (case-insensitive email).
CREATE UNIQUE INDEX IF NOT EXISTS boutiques_email_key
  ON public.boutiques (lower(email));
CREATE UNIQUE INDEX IF NOT EXISTS boutiques_owner_id_key
  ON public.boutiques (owner_id)
  WHERE owner_id IS NOT NULL;

-- The Boutique list is always read newest-first.
CREATE INDEX IF NOT EXISTS idx_boutiques_created_at
  ON public.boutiques (created_at DESC);

-- Only the server (service-role) reads/writes Boutique accounts. No anon or
-- authenticated policies are defined, so the table is invisible to the
-- browser and to signed-in customers/Boutique owners.
ALTER TABLE public.boutiques ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 2. Which Boutique a product belongs to
-- ----------------------------------------------------------------------------
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS boutique_id uuid
  REFERENCES public.boutiques(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_products_boutique_id
  ON public.products (boutique_id);

-- A Boutique product must name its Boutique. NOT VALID keeps any historical
-- rows readable while still enforcing the rule for every new insert/update.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'products_boutique_requires_boutique'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_boutique_requires_boutique
      CHECK (storefront <> 'boutique' OR boutique_id IS NOT NULL)
      NOT VALID;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Role note
-- ----------------------------------------------------------------------------
-- public.profiles.role is a free-text column with a 'customer' default and no
-- CHECK constraint, so the new 'boutique_owner' value needs no schema change.
-- The existing "Users can update own profile" policy pins role to its current
-- value, so an account can never promote itself; only the service role sets it.
