import { Loader2, X } from "lucide-react";
import { useState } from "react";
import { usePhone } from "@/core/store";
import { useAuth } from "@/lib/auth";
import { DEMO_PATIENT } from "@/scenarios/visit";

/** Bottom sheet on the lock screen: sign in a registered patient. */
export function LoginSheet({ onClose, onSuccess }: { onClose: () => void; onSuccess: () => void }) {
  const { signIn, configured } = useAuth();
  const { dispatch } = usePhone();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await signIn(identifier, password);
      onSuccess();
    } catch (signInError) {
      setError(signInError instanceof Error ? signInError.message : "Sign-in failed. Is local Supabase running?");
    } finally {
      setBusy(false);
    }
  }

  function useDemo() {
    dispatch({ type: "SET_OWNER", owner: { fullName: DEMO_PATIENT.fullName, phone: DEMO_PATIENT.phone, email: DEMO_PATIENT.email } });
    onSuccess();
  }

  return (
    <div className="absolute inset-0 z-40 flex items-end bg-black/40 animate-fade-in" onClick={onClose}>
      <form
        onSubmit={(event) => void submit(event)}
        onClick={(event) => event.stopPropagation()}
        className="w-full rounded-t-[28px] bg-white px-6 pb-10 pt-4 text-slate-900 animate-slide-up dark:bg-zinc-900 dark:text-white"
      >
        <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-slate-300" />
        <div className="mb-4 flex items-start justify-between">
          <div className="flex items-center gap-3">
            <img src="/gura-logo.png" alt="" className="h-11 w-11 rounded-xl bg-white object-contain ring-1 ring-slate-200" />
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">Gura Hospital</p>
              <p className="text-lg font-semibold">Patient sign-in</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1 text-slate-500"><X className="h-5 w-5" /></button>
        </div>
        <label className="block text-xs font-medium text-slate-500">Phone number or email</label>
        <input
          value={identifier}
          onChange={(event) => setIdentifier(event.target.value)}
          placeholder="+254 7XX XXX XXX"
          autoComplete="username"
          className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-[15px] outline-none focus:border-gura dark:border-zinc-700 dark:bg-zinc-800"
          required
        />
        <label className="mt-3 block text-xs font-medium text-slate-500">Password</label>
        <input
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="current-password"
          className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-[15px] outline-none focus:border-gura dark:border-zinc-700 dark:bg-zinc-800"
          required
        />
        {error ? <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p> : null}
        {!configured ? <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">Supabase is not configured for the simulator. Use the demo patient or set VITE_SUPABASE_URL in the main app's .env.local.</p> : null}
        <button type="submit" disabled={busy} className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-gura py-3 text-sm font-semibold text-white disabled:opacity-60">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Sign in
        </button>
        <button type="button" onClick={useDemo} className="mt-2 w-full py-2 text-xs font-medium text-slate-500 underline">
          Continue with demo patient (no sign-in)
        </button>
      </form>
    </div>
  );
}
