"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase/client";

export default function BoutiqueLayout({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  useEffect(() => {
    let active = true;
    const login = () => active && router.replace(`/login?next=${encodeURIComponent(path)}`);
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") login();
    });
    const check = async () => {
      // Only redirect on a definite signed-out answer. A transient network
      // failure must not throw a signed-in customer out of Boutique.
      const { data: { user }, error } = await supabase.auth.getUser();
      if (!error && (!user || user.is_anonymous)) login();
    };
    void check();
    window.addEventListener("focus", check);
    return () => {
      active = false;
      data.subscription.unsubscribe();
      window.removeEventListener("focus", check);
    };
  }, [path, router]);
  return children;
}
