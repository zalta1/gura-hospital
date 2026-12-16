import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/lib/portal/auth";
import { issuePatientEnrollmentCode } from "@/lib/portal/enrollment";
import { issueVisitCheckoutCode } from "@/lib/payments/checkout";
import { requirePortalRoles } from "@/lib/portal/portal-guard";
import { supabase } from "@/integrations/supabase/client";
import { PhoneSimulatorPreview } from "@/components/portal/PhoneSimulatorPreview";
import { phoneSimulatorUrl, type SimulatorChannel } from "@/lib/phone-simulator";

export const Route = createFileRoute("/staff/enrollment")({
  beforeLoad: () => requirePortalRoles(["admin", "staff"]),
  head: () => ({ meta: [{ title: "Patient enrollment | Gura Hospital" }] }),
  component: PatientEnrollment,
});

type Patient = { id: string; full_name: string; phone: string | null; email: string | null; profile_id: string | null };
type Channel = "SMS" | "WhatsApp" | "Phone call" | "Chrome" | "Gmail";
const channels: Channel[] = ["SMS", "WhatsApp", "Phone call", "Chrome", "Gmail"];
const simulatorChannel: Record<Channel, SimulatorChannel> = {
  SMS: "sms",
  WhatsApp: "whatsapp",
  "Phone call": "call",
  Chrome: "browser",
  Gmail: "email",
};

function PatientEnrollment() {
  const { profile } = useAuth();
  const [patients, setPatients] = useState<Patient[]>([]);
  const [patientId, setPatientId] = useState("");
  const [code, setCode] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [delivery, setDelivery] = useState<"sms" | "simulator" | null>(null);
  const [destination, setDestination] = useState("");
  const [deliveryStatus, setDeliveryStatus] = useState("");
  const [phone, setPhone] = useState("");
  const [nationalId, setNationalId] = useState("");
  const [channel, setChannel] = useState<Channel>("SMS");
  const [deliveryId, setDeliveryId] = useState(0);
  const [loading, setLoading] = useState(true);
  const [issuing, setIssuing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [registered, setRegistered] = useState<Patient[]>([]);
  const [registeredId, setRegisteredId] = useState("");
  const [visitCode, setVisitCode] = useState("");
  const [visitExpires, setVisitExpires] = useState("");
  const [visitError, setVisitError] = useState<string | null>(null);
  const [issuingVisit, setIssuingVisit] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { data, error: queryError } = await supabase.from("patients").select("id, full_name, phone, email, profile_id").order("full_name");
        if (!active) return;
        if (queryError) setError(queryError.message);
        else {
          const rows = (data ?? []) as Patient[];
          const available = rows.filter((row) => !row.profile_id);
          const signedUp = rows.filter((row) => row.profile_id);
          setPatients(available);
          setPatientId(available[0]?.id ?? "");
          setRegistered(signedUp);
          setRegisteredId(signedUp[0]?.id ?? "");
        }
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load patient records.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  const patient = useMemo(() => patients.find((row) => row.id === patientId) ?? null, [patients, patientId]);

  useEffect(() => {
    setPhone(patient?.phone ?? "");
    setNationalId("");
    setCode("");
    setDelivery(null);
  }, [patientId, patient?.phone]);

  async function issueCode() {
    if (!patient || !phone.trim() || !nationalId.trim()) return;
    setError(null);
    setCode("");
    setDelivery(null);
    setDeliveryStatus("");
    setDestination("");
    setIssuing(true);
    try {
      const issued = await issuePatientEnrollmentCode({ patientId: patient.id, phone, nationalId });
      setCode(issued.code ?? "");
      setExpiresAt(issued.expiresAt);
      setDelivery(issued.delivery);
      setDestination(issued.destination);
      setDeliveryStatus(issued.status ?? "");
      setNationalId("");
      if (issued.delivery === "simulator" && issued.code) setDeliveryId((id) => id + 1);
    } catch (issueError) {
      setError(issueError instanceof Error ? issueError.message : "Could not issue an enrollment code.");
    } finally {
      setIssuing(false);
    }
  }

  const portalUrl = typeof window === "undefined" ? "http://localhost:3001/enroll" : `${window.location.origin}/enroll`;
  const recipient = channel === "Gmail" ? patient?.email || "Patient email not recorded" : phone || patient?.phone || "Patient phone not recorded";
  const simulatorOwner = useMemo(
    () => (patient ? { fullName: patient.full_name, phone: phone || patient.phone || "", email: patient.email } : null),
    [patient, phone],
  );
  const simulatorDelivery = useMemo(
    () =>
      delivery === "simulator" && code && patient
        ? { patientName: patient.full_name, phone: phone || patient.phone || "", email: patient.email, code, expiresAt, portalUrl }
        : null,
    [delivery, code, patient, phone, expiresAt, portalUrl],
  );
  const message = `Hello ${patient?.full_name ?? ""}, activate your Gura Hospital patient portal at ${portalUrl}. Your one-time code is ${code}. It expires ${expiresAt ? new Date(expiresAt).toLocaleString() : "in 24 hours"}.`;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <p className="eyebrow">Patient access</p>
        <h2 className="mt-1 font-display text-2xl text-primary">Patient enrollment</h2>
        <p className="mt-2 text-sm text-muted-foreground">Record the patient’s phone and national ID, then send the one-time activation code by SMS or preview it in the local simulator.</p>
      </div>

      <section className="space-y-4 rounded-lg border border-border bg-card p-5 shadow-card">
        <div className="space-y-2">
          <Label htmlFor="patient">Patient record</Label>
          <select id="patient" value={patientId} onChange={(event) => setPatientId(event.target.value)} disabled={loading || issuing || patients.length === 0}
            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm">
            {patients.length === 0 ? <option value="">No unlinked patient records</option> : patients.map((row) => (
              <option key={row.id} value={row.id}>{row.full_name}{row.phone ? ` · ${row.phone}` : ""}</option>
            ))}
          </select>
          {patient ? <p className="text-xs text-muted-foreground">Existing phone: {patient.phone || "not recorded"} · Email: {patient.email || "not recorded"}</p> : null}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="enrollment-phone">Kenyan mobile number</Label>
            <Input id="enrollment-phone" type="tel" autoComplete="tel" placeholder="+254 7XX XXX XXX" value={phone} onChange={(event) => setPhone(event.target.value)} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="enrollment-national-id">Patient national ID number</Label>
            <Input id="enrollment-national-id" inputMode="numeric" autoComplete="off" placeholder="Enter the ID from the patient record" value={nationalId} onChange={(event) => setNationalId(event.target.value)} required />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">The activation SMS is addressed to this phone. The ID number is stored only as a salted password hash for verification.</p>
        <Button type="button" variant="gold" onClick={() => void issueCode()} disabled={!patient || !phone.trim() || !nationalId.trim() || issuing}>
          {issuing ? "Issuing and sending…" : delivery === "sms" ? "Replace code and resend SMS" : code ? "Replace activation code" : "Issue activation code"}
        </Button>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        {delivery === "sms" ? <div role="status" className="rounded-md border border-green-700/30 bg-green-50 p-4 text-sm text-green-900">
          Activation SMS sent to {destination}{deliveryStatus ? ` · ${deliveryStatus}` : ""}. It expires {new Date(expiresAt).toLocaleString()}.
        </div> : null}
        {delivery === "simulator" && code ? <div className="rounded-md border border-gold/50 bg-surface p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Local simulator code · expires {new Date(expiresAt).toLocaleString()}</p>
          <p className="mt-2 font-mono text-2xl font-bold tracking-[0.18em] text-primary">{code}</p>
          <p className="mt-2 text-xs text-muted-foreground">No SMS provider is configured, so this code was not sent. Use the local preview below. Reissuing invalidates this code.</p>
        </div> : null}
      </section>

      {patient ? <section className="rounded-lg border border-border bg-card p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium">Send to</p>
            <p className="text-xs text-muted-foreground">Choose where the patient receives the activation message. The phone below shows that app.</p>
          </div>
          <a href={phoneSimulatorUrl()} target="_blank" rel="noreferrer" className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-primary hover:bg-surface">Open full simulator</a>
        </div>
        <div className="mt-3 flex flex-wrap gap-2" role="tablist" aria-label="Simulator channel">
          {channels.map((item) => <button key={item} type="button" role="tab" aria-selected={channel === item} onClick={() => setChannel(item)}
            className={`rounded-full border px-3 py-1.5 text-sm ${channel === item ? "border-primary bg-primary text-primary-foreground" : "border-border text-foreground"}`}>{item}</button>)}
        </div>
        <p className="mt-3 text-sm text-muted-foreground">To: {recipient}</p>
        <div className="mt-4">
          <PhoneSimulatorPreview
            channel={simulatorChannel[channel]}
            owner={simulatorOwner}
            delivery={simulatorDelivery}
            deliveryId={deliveryId}
            fallback={code && delivery === "simulator" ? <>
        <div className="rounded-lg border border-border bg-surface p-5">
          <p className="text-xs uppercase tracking-wider text-muted-foreground">{channel} · local preview</p>
          <p className="mt-2 text-sm text-muted-foreground">To: {recipient}</p>
          {channel === "Gmail" ? <>
            <p className="mt-4 border-b border-border pb-2 font-medium">Subject: Activate your Gura Hospital patient portal</p>
            <p className="mt-4 text-sm leading-6">{message}</p>
          </> : channel === "Phone call" ? <>
            <p className="mt-4 text-sm font-medium">Outgoing call script</p>
            <p className="mt-2 text-sm leading-6">“Hello, this is Gura Hospital calling. Your patient portal activation code is {code.split("").join(" ")}. It expires in 24 hours. Please visit {portalUrl} to activate your account.”</p>
          </> : <p className="mt-4 text-sm leading-6">{message}</p>}
        </div>
            </> : <p className="text-sm text-muted-foreground">Issue a code to preview the message.</p>}
          />
        </div>
        {simulatorDelivery ? <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" size="sm" onClick={() => setDeliveryId((id) => id + 1)}>Send code again via {channel}</Button>
          <p className="text-xs text-muted-foreground">Simulator only. Nothing is sent, called, or opened in an external service.</p>
        </div> : null}
      </section> : null}
      <section className="space-y-4 rounded-lg border border-border bg-card p-5 shadow-card">
        <div>
          <h3 className="font-display text-xl text-primary">Visit checkout code</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            For a patient who has already signed up. They can use this one-time code instead of a password to pay for a visit. The phone simulator does not register new patients.
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="registered-patient">Registered patient</Label>
          <select
            id="registered-patient"
            value={registeredId}
            onChange={(event) => {
              setRegisteredId(event.target.value);
              setVisitCode("");
            }}
            disabled={registered.length === 0 || issuingVisit}
            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
          >
            {registered.length === 0 ? (
              <option value="">No registered patients</option>
            ) : (
              registered.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.full_name}
                  {row.phone ? ` · ${row.phone}` : ""}
                </option>
              ))
            )}
          </select>
        </div>
        <Button
          type="button"
          variant="outlineNavy"
          disabled={!registeredId || issuingVisit}
          onClick={() => {
            setVisitError(null);
            setIssuingVisit(true);
            void issueVisitCheckoutCode(registeredId)
              .then((issued) => {
                setVisitCode(issued.code);
                setVisitExpires(issued.expiresAt);
              })
              .catch((issueError: unknown) => {
                setVisitError(issueError instanceof Error ? issueError.message : "Could not issue a visit code.");
              })
              .finally(() => setIssuingVisit(false));
          }}
        >
          {issuingVisit ? "Issuing…" : "Issue visit code"}
        </Button>
        {visitError ? <p className="text-sm text-destructive">{visitError}</p> : null}
        {visitCode ? (
          <div className="rounded-md border border-gold/50 bg-surface p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              One-time visit code · expires {new Date(visitExpires).toLocaleString("en-KE", { timeZone: "Africa/Nairobi" })}
            </p>
            <p className="mt-2 font-mono text-2xl font-bold tracking-[0.18em] text-primary">{visitCode}</p>
            <p className="mt-2 text-xs text-muted-foreground">
              The patient enters this with their phone number and national ID on Pay for a visit. It is not sent to a phone unless SMS is configured.
            </p>
          </div>
        ) : null}
      </section>
      <p className="text-xs text-muted-foreground">Issued by {profile?.full_name ?? "staff"}. Use synthetic records for local demonstrations.</p>
    </div>
  );
}
