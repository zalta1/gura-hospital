import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { PageHero } from "@/components/site/PageHero";
import { apiFetch, clearAuth, storeAuth, type AuthSession } from "@/lib/api";
import { useAuth } from "@/lib/portal/auth";
import { requirePortalRoles } from "@/lib/portal/portal-guard";

export const Route = createFileRoute("/staff/reviews")({
  beforeLoad: () => requirePortalRoles(["staff"]),
  head: () => ({
    meta: [{ title: "Staff review queue | Gura Hospital" }],
  }),
  component: StaffReviews,
});

type ReviewItem = {
  id: string;
  action_type: string;
  status: string;
  summary: string;
  created_at: string;
  payload: Record<string, unknown>;
};

function getUrgencyBadge(item: ReviewItem) {
  const summaryLower = (item.summary || "").toLowerCase();
  const payloadStr = JSON.stringify(item.payload || "").toLowerCase();
  const fullText = `${summaryLower} ${payloadStr}`;

  if (item.action_type === "create_escalation" || fullText.includes("emergency") || fullText.includes("esi_1")) {
    return <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-800">Critical / Emergency</span>;
  }
  if (fullText.includes("urgent") || fullText.includes("esi_3") || fullText.includes("fever") || fullText.includes("pain")) {
    return <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">Urgent Priority</span>;
  }
  if (item.action_type === "generate_sbar_summary") {
    return <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-semibold text-blue-800">Clinical SBAR Draft</span>;
  }
  return <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">Routine Review</span>;
}

function StaffReviews() {
  const { session, loading: authLoading, signOut } = useAuth();
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [authed, setAuthed] = useState(false);

  async function load() {
    const data = await apiFetch<{ items: ReviewItem[] }>("/reviews/pending");
    setItems(data.items);
  }

  useEffect(() => {
    if (authLoading) return;
    if (!session) {
      clearAuth();
      setAuthed(false);
      setItems([]);
      return;
    }
    clearAuth();
    setAuthed(false);
    setItems([]);
    let cancelled = false;
    setError(null);
    void apiFetch<AuthSession>("/auth/supabase-exchange", {
      method: "POST",
      headers: { Authorization: `Bearer ${session.access_token}` },
    }).then((apiSession) => {
      if (cancelled) return;
      storeAuth(apiSession);
      return load().then(() => { if (!cancelled) setAuthed(true); });
    }).catch((err: unknown) => {
      if (!cancelled) {
        clearAuth();
        setError(err instanceof Error ? err.message : "Could not connect to the review service.");
      }
    });
    return () => { cancelled = true; clearAuth(); };
  }, [authLoading, session]);

  async function decide(id: string, decision: "approve" | "reject") {
    await apiFetch(`/reviews/${id}/${decision}`, { method: "POST", body: "{}" });
    await load();
  }

  return (
    <>
      <PageHero
        title="Clinician & staff review"
        subtitle="Follow-up plans and clinically adjacent outbound messages stay here until a licensed professional approves them. The agent cannot send them on its own."
        kicker="Staff portal"
      />
      <section className="mx-auto max-w-3xl px-4 py-16">
        {!authed ? (
          <div className="space-y-3 border border-border bg-card p-8 shadow-card">
            <h2 className="text-xl">Connecting staff session</h2>
            {error ? <p className="text-sm text-destructive">{error}</p> : <p className="text-sm text-muted-foreground">{authLoading ? "Checking your portal session…" : "Verifying your staff access with the review service…"}</p>}
            <Button variant="outlineNavy" size="pill" onClick={() => void signOut()}>Sign out</Button>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-xl">Pending review</h2>
              <div className="flex gap-2">
                <Link to="/staff/enrollment" className="inline-flex items-center rounded-full border border-primary px-4 py-2 text-sm text-primary hover:bg-surface">Patient enrollment</Link>
                <Link to="/staff/lab-payments" className="inline-flex items-center rounded-full border border-primary px-4 py-2 text-sm text-primary hover:bg-surface">Lab payments</Link>
                <Button variant="outlineNavy" size="pill" onClick={() => void load()}>
                  Refresh
                </Button>
                <Button
                  variant="ghost"
                  size="pill"
                  onClick={() => {
                    clearAuth();
                    setAuthed(false);
                    setItems([]);
                    void signOut();
                  }}
                >
                  Sign out
                </Button>
              </div>
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            {items.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No items waiting. When the agent drafts a follow-up plan or patient message, it appears
                here.
              </p>
            ) : (
              items
                .slice()
                .sort((a, b) => {
                  const prio = (x: ReviewItem) => {
                    const str = `${x.summary} ${JSON.stringify(x.payload)}`.toLowerCase();
                    if (x.action_type === "create_escalation" || str.includes("emergency") || str.includes("esi_1")) return 3;
                    if (str.includes("urgent") || str.includes("esi_3")) return 2;
                    if (x.action_type === "generate_sbar_summary") return 1;
                    return 0;
                  };
                  return prio(b) - prio(a);
                })
                .map((item) => (
                <article key={item.id} className="border border-border bg-card p-6 shadow-card">
                  <div className="flex items-center justify-between">
                    <p className="nav-label text-gold">{item.action_type}</p>
                    {getUrgencyBadge(item)}
                  </div>
                  <h3 className="mt-2 text-lg">{item.summary}</h3>
                  <pre className="mt-3 overflow-x-auto bg-surface p-3 text-xs">
                    {JSON.stringify(item.payload, null, 2)}
                  </pre>
                  <div className="mt-4 flex gap-2">
                    <Button size="pill" onClick={() => void decide(item.id, "approve")}>
                      Approve
                    </Button>
                    <Button
                      size="pill"
                      variant="outlineNavy"
                      onClick={() => void decide(item.id, "reject")}
                    >
                      Return
                    </Button>
                  </div>
                </article>
              ))
            )}
            <p className="text-xs text-muted-foreground">
              Need the public site? <Link to="/">Return home</Link>
            </p>
          </div>
        )}
      </section>
    </>
  );
}
