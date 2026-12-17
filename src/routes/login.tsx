import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/portal/auth";

export const Route = createFileRoute("/login")({
  validateSearch: (search: Record<string, unknown>): { next?: "/pay-visit" } => {
    if (search["next"] === "/pay-visit") return { next: "/pay-visit" };
    return {};
  },
  head: () => ({ meta: [{ title: "Sign in | Gura Hospital" }] }),
  component: LoginPage,
});

type Method = "password" | "code";

function deviceId(): string {
  const key = "gura-device-id";
  const existing = window.localStorage.getItem(key);
  if (existing) return existing;
  const created = crypto.randomUUID();
  window.localStorage.setItem(key, created);
  return created;
}

async function establishSession(accessToken: string, refreshToken: string) {
  const { error } = await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
  if (error) throw error;
}

function LoginPage() {
  const { profile, patientId, loading } = useAuth();
  const navigate = useNavigate();
  const { next } = Route.useSearch();
  const [method, setMethod] = useState<Method>("password");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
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

  async function signInWithPassword(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/patient-password", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-gura-device": deviceId() },
        body: JSON.stringify({ identifier: phone.trim(), password }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        accessToken?: string;
        refreshToken?: string;
      };
      if (!response.ok || !body.accessToken || !body.refreshToken) {
        throw new Error(body.error || "Phone number or password is incorrect.");
      }
      await establishSession(body.accessToken, body.refreshToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Phone number or password is incorrect.");
    } finally {
      setSubmitting(false);
    }
  }

  async function sendCode() {
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/patient-code", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-gura-device": deviceId() },
        body: JSON.stringify({ phone: phone.trim() }),
      });
      const body = (await response.json().catch(() => ({}))) as { message?: string };
      setCodeSent(true);
      setNotice(body.message || "If this number is registered with Gura Hospital, we've sent a sign-in code. It expires in 5 minutes.");
    } catch {
      setCodeSent(true);
      setNotice("If this number is registered with Gura Hospital, we've sent a sign-in code. It expires in 5 minutes.");
    } finally {
      setSubmitting(false);
    }
  }

  async function signInWithCode(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/patient-code/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phone.trim(), code: code.trim() }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        accessToken?: string;
        refreshToken?: string;
      };
      if (!response.ok || !body.accessToken || !body.refreshToken) {
        throw new Error(body.error || "That code is incorrect or has expired.");
      }
      await establishSession(body.accessToken, body.refreshToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That code is incorrect or has expired.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-primary px-4 py-10">
      <div className="w-full max-w-md overflow-hidden rounded-lg border border-primary-foreground/10 bg-card shadow-float">
        <div className="bg-primary px-8 py-6 text-primary-foreground">
          <img src="/images/gura-logo.png" alt="" className="mb-3 h-14 w-14 rounded-md bg-white object-contain" />
          <p className="text-[10px] uppercase tracking-[0.16em] text-gold">Gura Hospital</p>
          <h1 className="mt-1 font-display text-2xl">Sign in</h1>
          <p className="mt-2 text-sm text-primary-foreground/70">
            Patients use the phone number registered with the hospital, plus a password or a code sent by SMS.
          </p>
        </div>
        <div className="space-y-5 bg-card px-8 py-8">
          <div className="grid grid-cols-2 gap-2 rounded-full bg-surface p-1" role="tablist" aria-label="Sign-in method">
            <button
              type="button"
              role="tab"
              aria-selected={method === "password"}
              className={`rounded-full px-3 py-2 text-sm ${method === "password" ? "bg-primary text-primary-foreground" : "text-foreground"}`}
              onClick={() => { setMethod("password"); setError(null); }}
            >
              Password
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={method === "code"}
              className={`rounded-full px-3 py-2 text-sm ${method === "code" ? "bg-primary text-primary-foreground" : "text-foreground"}`}
              onClick={() => { setMethod("code"); setError(null); }}
            >
              Text me a code
            </button>
          </div>

          {method === "password" ? (
            <form onSubmit={(event) => void signInWithPassword(event)} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="phone">Phone number</Label>
                <Input
                  id="phone"
                  type="tel"
                  autoComplete="username"
                  placeholder="+254 7XX XXX XXX"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  required
                />
                <p className="text-xs text-muted-foreground">Hospital staff can sign in with their email address instead.</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <Input
                  id="password"
                  type="password"
                  autoComplete="current-password"
                  minLength={8}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
                <p className="text-xs text-muted-foreground">At least 8 characters. Repeated failures pause sign-in.</p>
              </div>
              {error ? <p className="text-sm text-destructive">{error}</p> : null}
              <Button type="submit" variant="gold" size="pillLg" className="w-full" disabled={submitting}>
                {submitting ? "Signing in…" : "Sign in"}
              </Button>
            </form>
          ) : (
            <form onSubmit={(event) => void signInWithCode(event)} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="code-phone">Phone number registered with the hospital</Label>
                <Input
                  id="code-phone"
                  type="tel"
                  autoComplete="tel"
                  placeholder="+254 7XX XXX XXX"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  required
                />
              </div>
              <Button type="button" variant="outlineNavy" className="w-full" disabled={submitting || !phone.trim()} onClick={() => void sendCode()}>
                {submitting && !codeSent ? "Sending…" : "Send sign-in code"}
              </Button>
              {notice ? <p className="rounded-md bg-surface p-3 text-sm text-muted-foreground">{notice}</p> : null}
              <div className="space-y-2">
                <Label htmlFor="sms-code">6-digit code</Label>
                <Input
                  id="sms-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="000000"
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                  required
                />
              </div>
              {error ? <p className="text-sm text-destructive">{error}</p> : null}
              <Button type="submit" variant="gold" size="pillLg" className="w-full" disabled={submitting || code.length !== 6}>
                {submitting ? "Checking…" : "Sign in with code"}
              </Button>
              <p className="text-xs text-muted-foreground">
                The code arrives by SMS. On this local server it appears in the phone simulator, not on this page.
              </p>
            </form>
          )}

          <p className="text-center text-sm text-muted-foreground">
            Number changed?{" "}
            <Link to="/enroll" className="text-gold underline">
              Use the activation code from reception
            </Link>
          </p>
          {import.meta.env.DEV ? (
            <div className="rounded-md bg-surface p-3 text-xs text-muted-foreground">
              <p className="font-medium text-foreground">Local development accounts</p>
              <p className="mt-1">Patient: +254701007919 / GuraPatient2026! (Amina Wanjiru)</p>
              <p>Staff email: priya.nair@gura.example / gura-staff-demo</p>
              <p>Doctors: doctor@gura.example or doctor2@gura.example / gura-demo-2026</p>
              <p>Admin: admin@gurahospital.demo / DemoGura2026!</p>
              <p>Lab technician: labtech@gura.example / gura-lab-demo</p>
              <p>Senior lab technician: senior.lab@gura.example / gura-lab-senior</p>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function portalPath(role: string, patientId: string | null): "/admin" | "/doctor" | "/patient" | "/staff/reviews" | "/lab" | "/enroll" {
  if (role === "admin") return "/admin";
  if (role === "staff") return "/staff/reviews";
  if (role === "doctor") return "/doctor";
  if (role === "lab") return "/lab";
  return patientId ? "/patient" : "/enroll";
}
