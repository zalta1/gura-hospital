import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/lib/portal/auth";

export const Route = createFileRoute("/login")({
  validateSearch: (search: Record<string, unknown>): { next?: "/pay-visit" } => {
    if (search["next"] === "/pay-visit") return { next: "/pay-visit" };
    return {};
  },
  head: () => ({ meta: [{ title: "Sign in | Gura Hospital" }] }),
  component: LoginPage,
});

function LoginPage() {
  const { signIn, profile, patientId, loading } = useAuth();
  const navigate = useNavigate();
  const { next } = Route.useSearch();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (loading || !profile) return;
    if (profile.role === "patient" && next === "/pay-visit") {
      void navigate({ to: "/pay-visit" });
      return;
    }
    const dest = portalPath(profile.role, patientId);
    void navigate({ to: dest });
  }, [loading, profile, patientId, navigate, next]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await signIn(email.trim(), password);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Sign-in failed. Is local Supabase running?",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-primary px-4">
      <div className="w-full max-w-md overflow-hidden rounded-lg border border-primary-foreground/10 bg-card shadow-float">
        <div className="bg-primary px-8 py-6 text-primary-foreground">
          <img src="/images/gura-logo.png" alt="" className="mb-3 h-14 w-14 rounded-md bg-white object-contain" />
          <p className="text-[10px] uppercase tracking-[0.16em] text-gold">Gura Hospital</p>
          <h1 className="mt-1 font-display text-2xl">Hospital portal sign-in</h1>
          <p className="mt-2 text-sm text-primary-foreground/70">
            Sign in with your hospital account. Your role opens the correct portal.
          </p>
        </div>
        <form onSubmit={(e) => void onSubmit(e)} className="space-y-4 bg-card px-8 py-8">
          <div className="space-y-2">
            <Label htmlFor="email">Email or phone number</Label>
            <Input
              id="email"
              type="text"
              placeholder="you@example.com or +254 7XX XXX XXX"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <Button type="submit" variant="gold" size="pillLg" className="w-full" disabled={submitting}>
            {submitting ? "Signing in…" : "Sign in"}
          </Button>
          <p className="text-center text-sm text-muted-foreground">
            Have a patient activation code? <Link to="/enroll" className="text-gold underline">Create your patient account</Link>
          </p>
          {import.meta.env.DEV ? <div className="rounded-md bg-surface p-3 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">Local development accounts</p>
            <p className="mt-1">Admin: admin@gurahospital.demo / DemoGura2026!</p>
            <p>Staff: priya.nair@gura.example / gura-staff-demo</p>
            <p>Doctors: doctor@gura.example or doctor2@gura.example / gura-demo-2026</p>
            <p>Patient demo: amina.wanjiru@patient.example / GuraPatient2026!</p>
            <p className="mt-2">These local-only accounts are for development. Patient accounts are activated with a one-time code issued by hospital staff.</p>
          </div> : null}
        </form>
      </div>
    </div>
  );
}

function portalPath(role: string, patientId: string | null): "/admin" | "/doctor" | "/patient" | "/staff/reviews" | "/enroll" {
  if (role === "admin") return "/admin";
  if (role === "staff") return "/staff/reviews";
  if (role === "doctor") return "/doctor";
  return patientId ? "/patient" : "/enroll";
}
