// Throwaway AUDIT harness for the Boutique migration on embedded Postgres.
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import fs from "fs";
import path from "path";

const DIR = ".tmp-pgdata-boutique";
const PORT = 55455;
fs.rmSync(DIR, { recursive: true, force: true });

const ep = new EmbeddedPostgres({
  databaseDir: DIR,
  user: "postgres",
  password: "postgres",
  port: PORT,
  persistent: true,
  initdbFlags: ["--encoding=UTF8"],
});

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => {
  if (cond) { pass++; console.log(`PASS  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}  ${extra}`); }
};
const expectError = async (name, fn, needle) => {
  try { await fn(); check(name, false, "no error thrown"); }
  catch (e) { check(name, String(e.message).includes(needle), `got: ${String(e.message).split("\n")[0]}`); }
};

const client = new pg.Client({ host: "localhost", port: PORT, user: "postgres", password: "postgres", database: "postgres" });
const q = async (sql, params) => (await client.query(sql, params)).rows;

try {
  await ep.initialise();
  await ep.start();
  await client.connect();

  await client.query(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
    END $$;
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE TABLE IF NOT EXISTS auth.users (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text,
      raw_user_meta_data jsonb DEFAULT '{}'::jsonb);
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $fn$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid $fn$;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
    GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
  `);

  const migDir = path.join("supabase", "migrations");
  const all = fs.readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort();
  let migCount = 0;
  for (const f of all) { await client.query(fs.readFileSync(path.join(migDir, f), "utf8")); migCount++; }
  check("M1 all migrations apply cleanly (incl. 000014 boutique)", migCount === all.length && migCount >= 16, `count=${migCount}`);

  const mkUser = async (name) =>
    (await client.query(`INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (gen_random_uuid(),$1,$2) RETURNING id`,
      [`${name}@test.dev`, JSON.stringify({ name })])).rows[0].id;
  const member = await mkUser("Member");
  const member2 = await mkUser("Member2");
  const anonUser = await mkUser("Anon");

  await client.query(`INSERT INTO categories (id, name, slug) VALUES ('cat-1','Test','test') ON CONFLICT DO NOTHING`);
  await client.query(`
    INSERT INTO products (id, slug, name, brand, category_id, price, mrp, stock, status, images)
    VALUES ('prod-reg','reg','Regular','B', 'cat-1', 999, 1299, 50, 'live', '{}'),
           ('prod-btq','btq','Boutique','B', 'cat-1', 5000, 6000, 5, 'live', '{}'),
           ('prod-btq2','btq2','Boutique Two','B','cat-1', 700, 900, 1, 'live', '{}'),
           ('prod-btq3','btq3','Boutique Three','B','cat-1', 300, 400, 4, 'live', '{}'),
           ('prod-reg2','reg2','Cheap Regular','B','cat-1', 300, 400, 10, 'live', '{}')
  `);
  await client.query(`UPDATE products SET storefront='boutique' WHERE id LIKE 'prod-btq%'`);
  await client.query(`UPDATE products SET colors='{Gold}', sizes='{}' WHERE id='prod-btq3'`);
  await client.query(`
    INSERT INTO product_variants (id, product_id, sku, size, color, stock, price_override)
    VALUES ('v-red-m','prod-btq','SKU-RM','M','Red',3,4500),
           ('v-red-l','prod-btq','SKU-RL','L','Red',0,NULL)
  `);

  const asRole = async (role, uid, anon, fn) => {
    await client.query(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [uid ?? ""]);
    await client.query(`SELECT set_config('request.jwt.claims', $1, false)`,
      [anon ? JSON.stringify({ is_anonymous: true }) : ""]);
    await client.query(`SET ROLE ${role}`);
    try { return await fn(); }
    finally {
      await client.query(`RESET ROLE`);
      await client.query(`SELECT set_config('request.jwt.claim.sub', '', false)`);
      await client.query(`SELECT set_config('request.jwt.claims', '', false)`);
    }
  };

  // ---- RLS visibility ----
  const guestProducts = await asRole("anon", null, false, () => q(`SELECT id FROM products ORDER BY id`));
  check("R1 guest sees only regular live products", guestProducts.map((r) => r.id).join(",") === "prod-reg,prod-reg2", JSON.stringify(guestProducts));
  const guestVariants = await asRole("anon", null, false, () => q(`SELECT id FROM product_variants`));
  check("R2 guest sees no Boutique variants", guestVariants.length === 0, JSON.stringify(guestVariants));
  const memberProducts = await asRole("authenticated", member, false, () => q(`SELECT id FROM products ORDER BY id`));
  check("R3 member sees regular + boutique products", memberProducts.length === 5, JSON.stringify(memberProducts));
  const anonProducts = await asRole("authenticated", anonUser, true, () => q(`SELECT id FROM products ORDER BY id`));
  check("R4 anonymous sign-in (uid, is_anonymous) is NOT a member", anonProducts.map((r) => r.id).join(",") === "prod-reg,prod-reg2", JSON.stringify(anonProducts));
  const anonMemberFlag = await asRole("authenticated", anonUser, true, () => q(`SELECT public.is_boutique_member() AS m`));
  check("R5 is_boutique_member() false for anonymous session", anonMemberFlag[0].m === false);

  // ---- add_boutique_cart_item ----
  const addB = (uid, pid, color, size, qty, price) =>
    q(`SELECT * FROM public.add_boutique_cart_item($1,$2,$3,$4,$5)`, [pid, color, size, qty, price]);
  const addAsMember = (uid, ...args) => asRole("authenticated", uid, false, () => addB(uid, ...args));

  await expectError("B1 guest cannot add a Boutique item",
    () => asRole("anon", null, false, () => addB(null, "prod-btq", "Red", "M", 1, 4500)), "unauthenticated");
  await expectError("B2 Boutique item requires the exact variant (missing size)",
    () => addAsMember(member, "prod-btq", "Red", null, 1, 4500), "invalid_variant");
  await expectError("B3 wrong acknowledged price is rejected",
    () => addAsMember(member, "prod-btq", "Red", "M", 1, 4000), "boutique_price_changed");
  await expectError("B4 regular product cannot be added via the Boutique RPC",
    () => addAsMember(member, "prod-reg", null, null, 1, 999), "product_unavailable");
  await expectError("B5 quantity above the per-line cap rejected",
    () => addAsMember(member, "prod-btq", "Red", "M", 11, 4500), "invalid_item");

  const b1 = (await addAsMember(member, "prod-btq", "Red", "M", 1, 4500))[0];
  check("B6 member adds exact Boutique variant", b1 && b1.quantity === 1 && b1.color === "Red" && b1.size === "M", JSON.stringify(b1));
  const b2 = (await addAsMember(member, "prod-btq", "Red", "M", 2, 4500))[0];
  const rows = await q(`SELECT quantity FROM cart_items WHERE user_id=$1 AND product_id='prod-btq'`, [member]);
  check("B7 repeat add merges into the same row (NULL-safe identity)", rows.length === 1 && rows[0].quantity === 3, JSON.stringify(rows));
  await expectError("B8 merge respects the 10-piece cap",
    () => addAsMember(member, "prod-btq", "Red", "M", 9, 4500), "cart_quantity_limit");

  const b3 = (await addAsMember(member2, "prod-btq3", "Gold", null, 1, 300))[0];
  check("B9 variant-less Boutique validates its exposed options", b3 && b3.color === "Gold" && b3.size === null, JSON.stringify(b3));
  await expectError("B10 variant-less Boutique rejects an option it does not offer",
    () => addAsMember(member2, "prod-btq3", "Silver", null, 1, 300), "invalid_variant");
  await expectError("B11 Boutique item with required option omitted is rejected",
    () => addAsMember(member2, "prod-btq3", null, null, 1, 300), "invalid_variant");

  // ---- pv_quote ----
  const quoteAs = (role, uid, anon, items, coupon = null) =>
    asRole(role, uid, anon, () => q(`SELECT public.pv_quote($1::jsonb,$2) AS r`, [JSON.stringify(items), coupon]))
      .then((r) => r[0].r);
  const btqLine = { product_id: "prod-btq", quantity: 1, color: "Red", size: "M" };

  await expectError("Q1 guest checkout of a Boutique line is product_not_found",
    () => quoteAs("anon", null, false, [btqLine]), "product_not_found");
  const q1 = await quoteAs("authenticated", member, false, [btqLine]);
  check("Q2 member quote uses the variant override price (4500) and no shipping surcharge issue",
    Number(q1.subtotal) === 4500 && Number(q1.total) === 4500 && Number(q1.shipping_fee) === 0, JSON.stringify(q1));
  await expectError("Q3 quote rejects an acknowledged price that differs",
    () => quoteAs("authenticated", member, false, [{ ...btqLine, expected_price: 4000 }]), "boutique_price_changed");
  const q4 = await quoteAs("authenticated", member, false, [{ ...btqLine, expected_price: 4500 }]);
  check("Q4 quote accepts the matching acknowledged price", Number(q4.total) === 4500, JSON.stringify(q4));
  await expectError("Q5 exact variant required at quote time",
    () => quoteAs("authenticated", member, false, [{ product_id: "prod-btq", quantity: 1, color: "Red" }]), "invalid_variant");
  await expectError("Q6 repeated lines cannot each pass the stock check independently",
    () => quoteAs("authenticated", member2, false, [
      { product_id: "prod-btq2", quantity: 1 },
      { product_id: "prod-btq2", quantity: 1 },
    ]), "insufficient_stock");

  const q7 = await quoteAs("anon", null, false, [{ product_id: "prod-reg", quantity: 2 }]);
  check("Q7 regular product quote is unchanged (999 x 2, free shipping threshold)",
    Number(q7.subtotal) === 1998 && Number(q7.total) === 1998, JSON.stringify(q7));
  const q8 = await quoteAs("anon", null, false, [{ product_id: "prod-reg2", quantity: 1 }]);
  check("Q8 regular product under threshold still charges the 50 delivery fee",
    Number(q8.subtotal) === 300 && Number(q8.shipping_fee) === 50 && Number(q8.total) === 350, JSON.stringify(q8));
  await expectError("Q9 regular product is still visible to a guest at quote time (no regression on unknown product)",
    () => quoteAs("anon", null, false, [{ product_id: "prod-btq2", quantity: 1 }]), "product_not_found");

  console.log(`\nRESULT: ${pass}/${pass + fail} checks passed`);
  if (fail) process.exitCode = 1;
} catch (e) {
  console.error("HARNESS ERROR:", e);
  process.exitCode = 1;
} finally {
  try { await client.end(); } catch {}
  try { await ep.stop(); } catch {}
  for (let i = 0; i < 5; i++) {
    try { fs.rmSync(DIR, { recursive: true, force: true }); break; }
    catch { await new Promise((r) => setTimeout(r, 1000)); }
  }
}
