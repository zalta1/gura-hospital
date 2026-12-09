import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/portal/auth";
import { claimPatientEnrollmentCode } from "@/lib/portal/enrollment";
import { normalizeKenyanPhoneNumber } from "@/lib/portal/kenya-phone";

export const Route = createFileRoute("/enroll")({
  head: () => ({ meta: [{ title: "Activate patient portal | Gura Hospital" }] }),
  component: EnrollPage,
});

function EnrollPage() {
  const { user, patientId, refresh } = useAuth();
  const navigate = useNavigate();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [phone, setPhone] = useState("");
  const [nationalId, setNationalId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function activate() {
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      if (!user) {
        const contact = email.trim()
          ? { email: email.trim() }
          : { phone: normalizeKenyanPhoneNumber(phone) };
        const { data, error: signUpError } = await supabase.auth.signUp({
          ...contact,
          password,
          options: { data: { full_name: fullName.trim() } },
        });
        if (signUpError) throw signUpError;
        if (!data.session) {
          setNotice("Your account was created. Sign in with your email or phone number, then return here with your activation code.");
          return;
        }
      }
      await claimPatientEnrollmentCode({ code, phone, nationalId });
      await refresh();
      await navigate({ to: "/patient" });
    } catch (activationError) {
      setError(activationError instanceof Error ? activationError.message : "Could not activate this patient account.");
    } finally {
      setSubmitting(false);
    }
  }

  if (patientId) return <main className="mx-auto max-w-lg px-4 py-16 text-center">
    <h1 className="font-display text-2xl text-primary">Your patient portal is active</h1>
    <Link to="/patient" className="mt-4 inline-block text-gold underline">Open patient portal</Link>
  </main>;

  return (
    <main className="flex min-h-screen items-center justify-center bg-primary px-4 py-10">
      <section className="w-full max-w-lg overflow-hidden rounded-lg border border-primary-foreground/10 bg-card shadow-float">
        <header className="bg-primary px-8 py-6 text-primary-foreground">
          <p className="text-[10px] uppercase tracking-[0.16em] text-gold">Gura Hospital · patient access</p>
          <h1 className="mt-1 font-display text-2xl">Activate your portal account</h1>
          <p className="mt-2 text-sm text-primary-foreground/70">Use the one-time code from hospital staff. It expires after 24 hours.</p>
        </header>
        <form onSubmit={(event) => { event.preventDefault(); void activate(); }} className="space-y-4 px-8 py-7">
          {!user ? <>
            <div className="space-y-2"><Label htmlFor="full-name">Full name</Label><Input id="full-name" autoComplete="name" value={fullName} onChange={(event) => setFullName(event.target.value)} required /></div>
            <div className="space-y-2"><Label htmlFor="email">Email (optional)</Label><Input id="email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} /><p className="text-xs text-muted-foreground">Leave blank to use your phone number to sign in.</p></div>
            <div className="space-y-2"><Label htmlFor="password">Create password</Label><Input id="password" type="password" autoComplete="new-password" minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} required /></div>
          </> : <p className="rounded-md bg-surface p-3 text-sm text-muted-foreground">Signed in as {user.email ?? user.phone ?? "patient"}. Enter the code to link your patient record.</p>}
          <div className="space-y-2"><Label htmlFor="phone">Phone number used for your activation code</Label><Input id="phone" type="tel" autoComplete="tel" placeholder="+254 7XX XXX XXX" value={phone} onChange={(event) => setPhone(event.target.value)} required /></div>
          <div className="space-y-2"><Label htmlFor="national-id">National ID number</Label><Input id="national-id" inputMode="numeric" autoComplete="off" maxLength={12} value={nationalId} onChange={(event) => setNationalId(event.target.value)} required /></div>
          <div className="space-y-2"><Label htmlFor="code">Activation code</Label><Input id="code" autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} required /></div>
          <p className="text-xs text-muted-foreground">Your phone number and ID must match the details registered by hospital staff. Your ID is checked against a salted hash and is not stored in plaintext.</p>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          {notice ? <p role="status" className="rounded-md bg-surface p-3 text-sm text-muted-foreground">{notice}</p> : null}
          <Button type="submit" variant="gold" size="pillLg" className="w-full" disabled={submitting}>{submitting ? "Activating…" : "Activate account"}</Button>
          <p className="text-center text-sm text-muted-foreground">Already have an account? <Link to="/login" className="text-gold underline">Sign in</Link> and return here with your code.</p>
        </form>
      </section>
    </main>
  );
}
