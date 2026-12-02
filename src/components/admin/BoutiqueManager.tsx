"use client";

import { useState } from "react";
import {
  Check,
  Copy,
  Loader2,
  Plus,
  Store,
  X,
} from "lucide-react";
import type { AdminBoutique } from "@/lib/adminTypes";
import {
  adminCreateBoutique,
  type CreateBoutiqueInput,
} from "@/app/actions/admin/boutiques";

const EMPTY_FORM: CreateBoutiqueInput = {
  name: "",
  ownerName: "",
  email: "",
  password: "",
  address: "",
  phone: "",
  pincode: "",
  deliveryAddress: "",
};

const FIELD_CLASS =
  "w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-black text-xs placeholder:text-neutral-400 focus:border-black focus:outline-none focus:ring-1 focus:ring-black";

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export function BoutiqueManager({ initialBoutiques }: { initialBoutiques: AdminBoutique[] }) {
  const [boutiques, setBoutiques] = useState<AdminBoutique[]>(initialBoutiques);
  const [isCreating, setIsCreating] = useState(false);
  const [form, setForm] = useState<CreateBoutiqueInput>(EMPTY_FORM);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [created, setCreated] = useState<{
    boutique: AdminBoutique;
    email: string;
    password: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const setField = (field: keyof CreateBoutiqueInput, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const openCreate = () => {
    setForm(EMPTY_FORM);
    setError("");
    setCreated(null);
    setCopied(false);
    setIsCreating(true);
  };

  const closeModal = () => {
    setIsCreating(false);
    setCreated(null);
    setForm(EMPTY_FORM);
    setError("");
    setCopied(false);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSaving(true);

    // Capture the credentials the admin entered so the one-time confirmation
    // can show them. They are never returned by the server response.
    const submittedEmail = form.email.trim();
    const submittedPassword = form.password;

    try {
      const result = await adminCreateBoutique(form);
      if (!result.success) {
        setError(result.error);
        return;
      }
      setBoutiques((prev) => [result.data.boutique, ...prev]);
      setCreated({
        boutique: result.data.boutique,
        email: submittedEmail,
        password: submittedPassword,
      });
      setForm(EMPTY_FORM);
    } catch {
      setError("Could not create the Boutique. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const copyCredentials = async () => {
    if (!created) return;
    const text = [
      `Boutique: ${created.boutique.name}`,
      `Owner: ${created.boutique.ownerName}`,
      `Login email: ${created.email}`,
      `Password: ${created.password}`,
    ].join("\n");

    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setError("Could not copy automatically. Select the credentials and copy them manually.");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Store className="h-6 w-6 text-black" />
            <h1 className="text-xl sm:text-2xl font-extrabold text-black tracking-tight">
              Boutique Management
            </h1>
          </div>
          <p className="text-xs text-neutral-500 mt-1">
            {boutiques.length} Boutique{boutiques.length === 1 ? "" : "s"} registered • Accounts have the Boutique owner role, not admin access
          </p>
        </div>

        <button
          onClick={openCreate}
          className="flex items-center gap-1.5 rounded-md bg-black hover:bg-neutral-800 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition-colors"
        >
          <Plus className="h-4 w-4" />
          <span>Create New Boutique</span>
        </button>
      </div>

      <div className="rounded-xl border border-neutral-200 bg-white overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-600 uppercase tracking-wider text-[11px] font-semibold">
              <tr>
                <th className="p-4">Boutique</th>
                <th className="p-4">Owner</th>
                <th className="p-4">Login Email</th>
                <th className="p-4">Phone</th>
                <th className="p-4">PIN Code</th>
                <th className="p-4">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {boutiques.length > 0 ? (
                boutiques.map((b) => (
                  <tr key={b.id} className="hover:bg-neutral-50/80 transition-colors align-top">
                    <td className="p-4">
                      <p className="font-bold text-black text-sm">{b.name}</p>
                      <p className="text-neutral-500 text-[11px] mt-0.5 max-w-[220px]">
                        {b.address}
                      </p>
                    </td>
                    <td className="p-4 font-semibold text-black">{b.ownerName}</td>
                    <td className="p-4 font-mono text-neutral-700">{b.email}</td>
                    <td className="p-4 font-mono text-neutral-700">{b.phone}</td>
                    <td className="p-4 font-mono text-neutral-700">{b.pincode}</td>
                    <td className="p-4 text-neutral-600">{formatDate(b.createdAt)}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-neutral-500">
                    No Boutiques created yet. Use <strong>Create New Boutique</strong> to add the first one.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {isCreating && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2 sm:p-4 backdrop-blur-xs">
          <div className="relative w-full max-w-2xl rounded-2xl border border-neutral-200 bg-white shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="flex items-center justify-between border-b border-neutral-100 bg-neutral-50 px-6 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-black text-white">
                  <Store className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-extrabold text-black">
                    {created ? "Boutique Created" : "Create New Boutique"}
                  </h2>
                  <p className="text-xs text-neutral-500">
                    {created ? "Share these credentials manually" : "Creates a real login with the Boutique owner role"}
                  </p>
                </div>
              </div>
              <button
                onClick={closeModal}
                className="rounded-full p-1.5 text-neutral-500 hover:bg-neutral-100 hover:text-black transition-colors"
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {created ? (
              <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-emerald-800">
                  <p className="font-bold text-sm">{created.boutique.name} was created successfully.</p>
                  <p className="mt-1">
                    The account has the <strong>Boutique owner</strong> role and no admin access.
                  </p>
                </div>

                <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 space-y-3">
                  <p className="font-bold uppercase tracking-wider text-neutral-600">
                    Login Credentials (shown once)
                  </p>
                  <div className="space-y-2 font-mono text-sm">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 rounded-md bg-white border border-neutral-200 px-3 py-2">
                      <span className="text-[10px] font-sans font-bold uppercase tracking-wider text-neutral-500">Email</span>
                      <span className="text-black break-all">{created.email}</span>
                    </div>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 rounded-md bg-white border border-neutral-200 px-3 py-2">
                      <span className="text-[10px] font-sans font-bold uppercase tracking-wider text-neutral-500">Password</span>
                      <span className="text-black break-all">{created.password}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={copyCredentials}
                    className="flex items-center gap-1.5 rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs font-semibold text-black hover:bg-neutral-50"
                  >
                    {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                    <span>{copied ? "Copied" : "Copy Credentials"}</span>
                  </button>
                </div>

                <p className="text-[11px] text-neutral-500">
                  This password will not be shown again and is not stored in any database table.
                  Share it with the Boutique owner yourself — nothing is sent automatically.
                </p>

                {error && (
                  <p className="text-xs font-medium text-rose-600">{error}</p>
                )}

                <div className="flex justify-end border-t border-neutral-100 pt-4">
                  <button
                    type="button"
                    onClick={closeModal}
                    className="rounded-md bg-black hover:bg-neutral-800 px-5 py-2 text-xs font-semibold text-white"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-6 space-y-4 text-xs">
                {error && (
                  <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">
                    {error}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="space-y-1 font-semibold text-neutral-700">
                    <span>Boutique Name *</span>
                    <input
                      type="text"
                      required
                      value={form.name}
                      onChange={(e) => setField("name", e.target.value)}
                      placeholder="e.g. Meera Boutique"
                      className={FIELD_CLASS}
                    />
                  </label>

                  <label className="space-y-1 font-semibold text-neutral-700">
                    <span>Owner Name *</span>
                    <input
                      type="text"
                      required
                      value={form.ownerName}
                      onChange={(e) => setField("ownerName", e.target.value)}
                      placeholder="e.g. Meera Sharma"
                      className={FIELD_CLASS}
                    />
                  </label>

                  <label className="space-y-1 font-semibold text-neutral-700">
                    <span>Email Address *</span>
                    <input
                      type="email"
                      required
                      autoComplete="off"
                      value={form.email}
                      onChange={(e) => setField("email", e.target.value)}
                      placeholder="owner@example.com"
                      className={FIELD_CLASS}
                    />
                  </label>

                  <label className="space-y-1 font-semibold text-neutral-700">
                    <span>Password *</span>
                    <input
                      type="password"
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={form.password}
                      onChange={(e) => setField("password", e.target.value)}
                      placeholder="Minimum 8 characters"
                      className={FIELD_CLASS}
                    />
                  </label>

                  <label className="space-y-1 font-semibold text-neutral-700">
                    <span>Phone Number *</span>
                    <input
                      type="tel"
                      required
                      inputMode="numeric"
                      value={form.phone}
                      onChange={(e) => setField("phone", e.target.value)}
                      placeholder="10-digit mobile number"
                      className={FIELD_CLASS}
                    />
                  </label>

                  <label className="space-y-1 font-semibold text-neutral-700">
                    <span>PIN Code *</span>
                    <input
                      type="text"
                      required
                      inputMode="numeric"
                      value={form.pincode}
                      onChange={(e) => setField("pincode", e.target.value)}
                      placeholder="6-digit PIN code"
                      className={FIELD_CLASS}
                    />
                  </label>
                </div>

                <label className="block space-y-1 font-semibold text-neutral-700">
                  <span>Address *</span>
                  <textarea
                    required
                    rows={2}
                    value={form.address}
                    onChange={(e) => setField("address", e.target.value)}
                    placeholder="Boutique street address"
                    className={FIELD_CLASS}
                  />
                </label>

                <label className="block space-y-1 font-semibold text-neutral-700">
                  <span>Delivery Address *</span>
                  <textarea
                    required
                    rows={2}
                    value={form.deliveryAddress}
                    onChange={(e) => setField("deliveryAddress", e.target.value)}
                    placeholder="Address used for deliveries"
                    className={FIELD_CLASS}
                  />
                </label>

                <div className="flex items-center justify-end gap-3 border-t border-neutral-100 pt-4">
                  <button
                    type="button"
                    onClick={closeModal}
                    disabled={saving}
                    className="rounded-md border border-neutral-300 bg-white px-4 py-2 text-xs font-semibold text-black hover:bg-neutral-50 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="flex items-center gap-1.5 rounded-md bg-black hover:bg-neutral-800 px-5 py-2 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>{saving ? "Saving..." : "Save"}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
