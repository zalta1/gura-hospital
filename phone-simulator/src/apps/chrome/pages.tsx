import { CalendarClock, CheckCircle2, ChevronRight, CircleAlert, Download, ExternalLink, FileText, Loader2, MapPin, Pill, ShieldCheck, Star, Ticket, Wallet } from "lucide-react";
import { useState, type ReactNode } from "react";
import { GURA, PORTAL } from "@/core/identity";
import { usePhone } from "@/core/store";
import { formatKes, uid } from "@/core/util";
import { useOwner } from "@/os/useOwner";
import { buildVisit, formatAppointment, labTotal, medTotal, urls, type Visit } from "@/scenarios/visit";
import type { ParsedUrl } from "./router";

/** Payments made in this session, so pages remember them across navigation. */
const paidRefs = new Map<string, string>();
const rescheduled = new Map<string, string>();
const ratings = new Map<string, number>();

export function PageView({ parsed }: { parsed: ParsedUrl }) {
  const owner = useOwner();
  const visit = buildVisit(owner);
  switch (parsed.page) {
    case "newtab":
      return <NewTab />;
    case "home":
      return <PortalHome visit={visit} />;
    case "enroll":
      return <Enroll code={parsed.search.get("code") ?? ""} />;
    case "visit-pay":
      return <VisitPay />;
    case "ticket":
      return parsed.param === visit.ticket ? <TicketPage visit={visit} /> : <NotFound parsed={parsed} />;
    case "reschedule":
      return parsed.param === visit.ticket ? <Reschedule visit={visit} /> : <NotFound parsed={parsed} />;
    case "pay":
      return parsed.param === visit.labRef || parsed.param === visit.medRef ? <Pay visit={visit} reference={parsed.param} /> : <NotFound parsed={parsed} />;
    case "results":
      return <Results visit={visit} />;
    case "plan":
      return <Plan visit={visit} />;
    case "doc":
      return <DocumentView visit={visit} id={parsed.param ?? ""} />;
    case "rate":
      return <Rate visit={visit} />;
    case "balance":
      return <Balance visit={visit} />;
    case "notfound":
      return <NotFound parsed={parsed} />;
  }
}

/* --------------------------------- layout -------------------------------- */

function PortalShell({ title, children }: { title: string; children: ReactNode }) {
  const owner = useOwner();
  const { openUrl } = usePhone();
  return (
    <div className="relative min-h-full bg-[#f4f6f5] text-[#14231f]">
      <header className="flex items-center justify-between bg-gura px-4 py-3 text-white">
        <button type="button" onClick={() => openUrl(urls.portal())} className="flex items-center gap-2">
          <img src={GURA.logo} alt="" className="h-8 w-8 rounded-md bg-white object-contain" />
          <span className="text-left leading-tight">
            <span className="block text-[9px] font-semibold uppercase tracking-[0.16em] text-gold">Gura Hospital</span>
            <span className="text-[13px]">Patient portal</span>
          </span>
        </button>
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-[13px] font-semibold">{owner.firstName[0]}</span>
      </header>
      <div className="p-4">
        <h1 className="mb-3 text-[20px] font-semibold text-gura">{title}</h1>
        {children}
      </div>
      <footer className="px-4 pb-6 text-center text-[11px] text-[#6b7c76]">
        <ShieldCheck className="mr-1 inline h-3 w-3" />Secure session · No cash payments at Gura
      </footer>
    </div>
  );
}

function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl bg-white p-4 shadow-sm ${className}`}>{children}</div>;
}

function PrimaryButton({ children, onClick, disabled }: { children: ReactNode; onClick?: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="flex w-full items-center justify-center gap-2 rounded-xl bg-gura py-3 text-[15px] font-semibold text-white disabled:opacity-50">
      {children}
    </button>
  );
}

/* --------------------------------- pages --------------------------------- */

function NewTab() {
  const { openUrl } = usePhone();
  return (
    <div className="flex flex-col items-center px-6 pt-16">
      <p className="text-[40px] font-semibold tracking-tight">
        <span className="text-[#4285f4]">G</span><span className="text-[#ea4335]">o</span><span className="text-[#fbbc05]">o</span><span className="text-[#4285f4]">g</span><span className="text-[#34a853]">l</span><span className="text-[#ea4335]">e</span>
      </p>
      <p className="mt-2 text-xs text-[#5f6368]">Type a URL above, or open a shortcut</p>
      <div className="mt-8 grid grid-cols-3 gap-6">
        {[
          { label: "Gura portal", url: urls.portal() },
          { label: "My balance", url: urls.balance() },
          { label: "Activate", url: `${PORTAL}/enroll` },
          { label: "Pay for a visit", url: `${PORTAL}/pay-visit` },
        ].map((shortcut) => (
          <button key={shortcut.label} type="button" onClick={() => openUrl(shortcut.url)} className="flex flex-col items-center gap-2 text-[12px]">
            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#f1f3f4] dark:bg-[#303134]"><img src={GURA.logo} alt="" className="h-8 w-8 rounded bg-white object-contain" /></span>
            {shortcut.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function NotFound({ parsed }: { parsed: ParsedUrl }) {
  return (
    <div className="flex min-h-full flex-col items-start bg-white px-8 pt-20 text-[#202124] dark:bg-[#202124] dark:text-[#e8eaed]">
      <FileText className="h-12 w-12 text-[#5f6368]" />
      <h1 className="mt-6 text-[22px] font-medium">Page not found</h1>
      <p className="mt-3 text-[14px] text-[#5f6368]">
        <span className="font-semibold">{parsed.host || parsed.href}</span> isn't available inside the simulator. Only Gura Hospital pages open here.
      </p>
      <p className="mt-6 text-[12px] text-[#5f6368]">ERR_SIMULATOR_PAGE_NOT_FOUND</p>
    </div>
  );
}

function PortalHome({ visit }: { visit: Visit }) {
  const owner = useOwner();
  const { openUrl } = usePhone();
  const links = [
    { icon: Ticket, label: "My ticket", url: urls.ticket(visit) },
    { icon: FileText, label: "Lab results", url: urls.results(visit) },
    { icon: Pill, label: "Medication plan", url: urls.plan(visit) },
    { icon: Wallet, label: "Payments & balance", url: urls.balance() },
  ];
  return (
    <PortalShell title={`Hello, ${owner.firstName}`}>
      <Card className="bg-gura text-white">
        <p className="text-[11px] uppercase tracking-wider text-gold">Current visit</p>
        <p className="text-[26px] font-semibold">{visit.ticket}</p>
        <p className="text-[13px] text-white/80">{formatAppointment(visit.appointmentAt)} · {visit.doctor}</p>
        <div className="mt-3 rounded-lg bg-white/10 px-3 py-2 text-[12px]">You are <b>3rd</b> in the queue for {visit.room}</div>
      </Card>
      <div className="mt-3 space-y-2">
        {links.map((link) => (
          <button key={link.label} type="button" onClick={() => openUrl(link.url)} className="flex w-full items-center gap-3 rounded-2xl bg-white p-4 text-left shadow-sm">
            <link.icon className="h-5 w-5 text-gold" />
            <span className="flex-1 text-[15px] font-medium">{link.label}</span>
            <ChevronRight className="h-4 w-4 text-[#9aa8a3]" />
          </button>
        ))}
      </div>
      {!owner.live ? <p className="mt-3 text-[11px] text-[#6b7c76]">Demo patient: sign in on the lock screen to personalise this portal.</p> : null}
    </PortalShell>
  );
}

function VisitPay() {
  const owner = useOwner();
  const mainApp = (import.meta.env["VITE_MAIN_APP_URL"] as string | undefined) ?? "http://localhost:3001";
  return (
    <PortalShell title="Pay for a visit">
      <Card>
        <p className="text-[13px] text-[#4a5a55]">
          {owner.live
            ? `${owner.firstName}, this phone only opens the hospital payment page for a patient who has already signed up.`
            : "This phone does not register new patients. Sign in on the lock screen with an account that was activated at the hospital, then pay on the hospital portal."}
        </p>
        <div className="mt-4">
          <PrimaryButton onClick={() => window.open(`${mainApp}/pay-visit`, "_blank", "noopener")} disabled={!owner.live}>
            Open hospital payment <ExternalLink className="h-4 w-4" />
          </PrimaryButton>
        </div>
        {!owner.live ? <p className="mt-3 text-[11px] text-[#6b7c76]">The button stays off until a registered patient is signed in.</p> : null}
      </Card>
    </PortalShell>
  );
}

function Enroll({ code }: { code: string }) {
  const owner = useOwner();
  const mainApp = (import.meta.env["VITE_MAIN_APP_URL"] as string | undefined) ?? "http://localhost:3001";
  const [phone, setPhone] = useState(owner.phone);
  const [nationalId, setNationalId] = useState("");
  const [value, setValue] = useState(code);
  return (
    <PortalShell title="Activate your patient portal">
      <Card>
        <p className="text-[13px] text-[#4a5a55]">Enter the phone number and national ID you gave at reception, and the one-time code we sent you.</p>
        <div className="mt-3 space-y-3 text-[14px]">
          <Field label="Kenyan mobile number" value={phone} onChange={setPhone} placeholder="+254 7XX XXX XXX" />
          <Field label="National ID number" value={nationalId} onChange={setNationalId} placeholder="ID number" />
          <Field label="One-time code" value={value} onChange={setValue} placeholder="Code from your SMS" mono />
        </div>
        <div className="mt-4">
          <PrimaryButton onClick={() => window.open(`${mainApp}/enroll`, "_blank", "noopener")}>
            Continue to secure activation <ExternalLink className="h-4 w-4" />
          </PrimaryButton>
        </div>
        <p className="mt-3 text-[11px] text-[#6b7c76]">
          Simulator note: activation is completed on the real hospital portal ({mainApp}/enroll), which opens in a new browser tab. Enter the same phone, ID and code there.
        </p>
      </Card>
    </PortalShell>
  );
}

function Field({ label, value, onChange, placeholder, mono }: { label: string; value: string; onChange: (value: string) => void; placeholder: string; mono?: boolean }) {
  return (
    <label className="block">
      <span className="text-[12px] font-medium text-[#4a5a55]">{label}</span>
      <input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} className={`mt-1 w-full rounded-lg border border-[#d5ddda] px-3 py-2 outline-none focus:border-gura ${mono ? "font-mono tracking-[0.15em]" : ""}`} />
    </label>
  );
}

function QrCode({ seed }: { seed: string }) {
  const size = 21;
  const cells: boolean[] = [];
  let hash = [...seed].reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) >>> 0, 7);
  for (let i = 0; i < size * size; i += 1) {
    hash = (hash * 1103515245 + 12345) >>> 0;
    cells.push((hash >> 16) % 2 === 0);
  }
  const finder = (x: number, y: number) => {
    const inBox = (ox: number, oy: number) => x >= ox && x < ox + 7 && y >= oy && y < oy + 7;
    for (const [ox, oy] of [[0, 0], [size - 7, 0], [0, size - 7]] as const) {
      if (inBox(ox, oy)) {
        const dx = x - ox;
        const dy = y - oy;
        return dx === 0 || dy === 0 || dx === 6 || dy === 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4);
      }
    }
    return null;
  };
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="h-36 w-36" shapeRendering="crispEdges" aria-label="Ticket QR code">
      <rect width={size} height={size} fill="#fff" />
      {cells.map((on, index) => {
        const x = index % size;
        const y = Math.floor(index / size);
        const fixed = finder(x, y);
        return (fixed ?? on) ? <rect key={index} x={x} y={y} width="1" height="1" fill="#0f3d32" /> : null;
      })}
    </svg>
  );
}

function TicketPage({ visit }: { visit: Visit }) {
  const owner = useOwner();
  const { openUrl } = usePhone();
  const labPaid = paidRefs.has(visit.labRef);
  const medPaid = paidRefs.has(visit.medRef);
  const steps = [
    { label: "Consultation fee paid", done: true, detail: formatKes(visit.consultationFee) },
    { label: `See ${visit.doctor}`, done: labPaid, detail: visit.room },
    { label: "Lab tests", done: labPaid, detail: labPaid ? "Paid" : "If ordered by your doctor" },
    { label: "Pharmacy", done: medPaid, detail: medPaid ? "Paid · Counter 2" : "After the pharmacist agrees the cost" },
  ];
  const moved = rescheduled.get(visit.ticket);
  return (
    <PortalShell title="Your visit ticket">
      <Card className="flex flex-col items-center text-center">
        <p className="text-[12px] uppercase tracking-wider text-[#6b7c76]">Ticket</p>
        <p className="text-[30px] font-bold tracking-wide text-gura">{visit.ticket}</p>
        <QrCode seed={visit.ticket + owner.fullName} />
        <p className="mt-2 text-[14px] font-medium">{owner.fullName}</p>
        <p className="flex items-center gap-1 text-[13px] text-[#4a5a55]"><CalendarClock className="h-4 w-4" />{moved ?? formatAppointment(visit.appointmentAt)}</p>
        <p className="flex items-center gap-1 text-[13px] text-[#4a5a55]"><MapPin className="h-4 w-4" />{visit.campus} · {visit.room}</p>
        {moved ? <p className="mt-2 rounded-full bg-gold/15 px-3 py-1 text-[12px] text-[#7a5a14]">Rescheduled</p> : null}
      </Card>
      <Card className="mt-3">
        <p className="mb-2 text-[13px] font-semibold">One ticket for the whole visit</p>
        <ol className="space-y-2">
          {steps.map((step) => (
            <li key={step.label} className="flex items-start gap-2 text-[13px]">
              {step.done ? <CheckCircle2 className="h-5 w-5 shrink-0 text-[#1e8e5a]" /> : <span className="mt-0.5 h-4 w-4 shrink-0 rounded-full border-2 border-[#c3cdca]" />}
              <span><b>{step.label}</b><br /><span className="text-[#6b7c76]">{step.detail}</span></span>
            </li>
          ))}
        </ol>
      </Card>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" onClick={() => openUrl(urls.reschedule(visit))} className="rounded-xl border border-gura py-2.5 text-[14px] font-semibold text-gura">Reschedule</button>
        <button type="button" onClick={() => openUrl(urls.doc(`ticket-${visit.ticket}`))} className="rounded-xl bg-gura py-2.5 text-[14px] font-semibold text-white">Ticket PDF</button>
      </div>
    </PortalShell>
  );
}

function Reschedule({ visit }: { visit: Visit }) {
  const { reply } = usePhone();
  const [choice, setChoice] = useState<string | null>(null);
  const [done, setDone] = useState(rescheduled.get(visit.ticket) ?? null);
  const slots: Date[] = [];
  for (let day = 1; day <= 3; day += 1) {
    for (const [hour, minute] of [[9, 0], [11, 30], [14, 0]] as const) {
      const date = new Date(visit.appointmentAt);
      date.setDate(date.getDate() + day);
      date.setHours(hour, minute, 0, 0);
      slots.push(date);
    }
  }
  if (done) {
    return (
      <PortalShell title="Visit rescheduled">
        <Card className="text-center">
          <CheckCircle2 className="mx-auto h-12 w-12 text-[#1e8e5a]" />
          <p className="mt-2 text-[15px] font-semibold">New time confirmed</p>
          <p className="text-[14px] text-[#4a5a55]">{done}</p>
          <p className="mt-2 text-[12px] text-[#6b7c76]">Ticket {visit.ticket} stays the same. You will get an SMS reminder 1 hour before.</p>
        </Card>
      </PortalShell>
    );
  }
  return (
    <PortalShell title="Choose a new time">
      <p className="mb-3 text-[13px] text-[#4a5a55]">{visit.doctor} · {visit.specialty}. Your consultation payment moves with you.</p>
      <div className="grid grid-cols-2 gap-2">
        {slots.map((slot) => {
          const label = formatAppointment(slot);
          return (
            <button key={slot.toISOString()} type="button" onClick={() => setChoice(slot.toISOString())} className={`rounded-xl border px-2 py-3 text-[13px] ${choice === slot.toISOString() ? "border-gura bg-gura text-white" : "border-[#d5ddda] bg-white"}`}>
              {label}
            </button>
          );
        })}
      </div>
      <div className="mt-4">
        <PrimaryButton
          disabled={!choice}
          onClick={() => {
            if (!choice) return;
            const label = formatAppointment(new Date(choice));
            rescheduled.set(visit.ticket, label);
            setDone(label);
            reply("browser", "reschedule", `reschedule:${choice}`);
          }}
        >
          Confirm new time
        </PrimaryButton>
      </div>
    </PortalShell>
  );
}

function Pay({ visit, reference }: { visit: Visit; reference: string }) {
  const owner = useOwner();
  const { reply, dispatch } = usePhone();
  const isLab = reference === visit.labRef;
  const items = isLab ? visit.labTests.map((test) => ({ name: test.name, price: test.price })) : visit.meds.map((med) => ({ name: `${med.name} × ${med.qty}`, price: med.price }));
  const total = isLab ? labTotal(visit) : medTotal(visit);
  const [method, setMethod] = useState<"prompt" | "paybill">("prompt");
  const [stage, setStage] = useState<"form" | "prompt" | "processing" | "done">(paidRefs.has(reference) ? "done" : "form");
  const [pin, setPin] = useState("");

  function complete() {
    setStage("processing");
    window.setTimeout(() => {
      const receipt = `SIM${uid("").slice(-7).toUpperCase().replace(/[^A-Z0-9]/g, "X")}`;
      paidRefs.set(reference, receipt);
      setStage("done");
      // The mobile-money provider's confirmation SMS (simulated, local to the phone).
      dispatch({
        type: "DELIVER",
        event: { type: "sms", id: uid("mpesa"), at: Date.now(), threadId: "M-PESA", body: `${receipt} Confirmed. ${formatKes(total)} paid to GURA HOSPITAL for account ${reference}. (Simulated transaction)` },
      });
      reply("browser", "pay", `paid:${reference}`);
    }, 1600);
  }

  if (stage === "done") {
    return (
      <PortalShell title="Payment complete">
        <Card className="text-center">
          <CheckCircle2 className="mx-auto h-12 w-12 text-[#1e8e5a]" />
          <p className="mt-2 text-[22px] font-semibold">{formatKes(total)}</p>
          <p className="text-[13px] text-[#4a5a55]">Paid for {reference} · receipt {paidRefs.get(reference)}</p>
          <p className="mt-2 text-[12px] text-[#6b7c76]">{isLab ? "Go to the laboratory in Block B. You will be called by ticket number." : "Collect your medicine at Pharmacy counter 2."}</p>
        </Card>
      </PortalShell>
    );
  }

  return (
    <PortalShell title={isLab ? "Pay for lab tests" : "Pay for medicine"}>
      <p className="mb-3 rounded-lg bg-[#fff6e8] px-3 py-2 text-[12px] text-[#7a5b12]">
        Scenario preview only. This does not charge M-Pesa and does not issue a hospital ticket.
        {owner.live ? " A registered patient pays for a visit on the hospital portal." : " Sign in as a patient who has signed up at the hospital. This phone does not create patient records."}
      </p>
      <Card>
        <p className="text-[12px] text-[#6b7c76]">Ticket {visit.ticket} · Ref {reference}</p>
        <ul className="mt-2 divide-y divide-[#eef1f0] text-[14px]">
          {items.map((item) => (
            <li key={item.name} className="flex justify-between py-2"><span>{item.name}</span><span>{formatKes(item.price)}</span></li>
          ))}
        </ul>
        <div className="mt-1 flex justify-between border-t border-[#d5ddda] pt-2 text-[16px] font-semibold"><span>Total</span><span>{formatKes(total)}</span></div>
      </Card>
      <Card className="mt-3 space-y-2 text-[14px]">
        <p className="text-[13px] font-semibold">Payment method (no cash)</p>
        <label className="flex items-center gap-2"><input type="radio" checked={method === "prompt"} onChange={() => setMethod("prompt")} />M-Pesa prompt to {owner.phone}</label>
        <label className="flex items-center gap-2"><input type="radio" checked={method === "paybill"} onChange={() => setMethod("paybill")} />Send to hospital account</label>
        {method === "paybill" ? <p className="rounded-lg bg-[#f4f6f5] p-2 text-[12px]">Paybill <b>000 142</b> (demo) · Account <b>{reference}</b></p> : null}
      </Card>
      <div className="mt-4">
        <PrimaryButton onClick={() => (method === "prompt" ? setStage("prompt") : complete())}>
          {method === "prompt" ? `Send payment prompt · ${formatKes(total)}` : "I have paid"}
        </PrimaryButton>
      </div>

      {stage === "prompt" || stage === "processing" ? (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/50 px-8">
          <div className="w-full rounded-lg bg-white p-4 text-[14px] text-[#202124] shadow-2xl">
            {stage === "processing" ? (
              <p className="flex items-center justify-center gap-2 py-6"><Loader2 className="h-5 w-5 animate-spin" />Processing…</p>
            ) : (
              <>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#1e8e5a]">Payment prompt (simulated)</p>
                <p className="mt-2">Do you want to pay <b>{formatKes(total)}</b> to <b>GURA HOSPITAL</b> for account <b>{reference}</b>?</p>
                <p className="mt-3 text-[12px] text-[#5f6368]">Enter PIN (any 4 digits)</p>
                <input value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 4))} type="password" inputMode="numeric" className="mt-1 w-full border-b-2 border-[#1e8e5a] py-1 text-center text-[22px] tracking-[0.6em] outline-none" autoFocus />
                <div className="mt-4 flex justify-end gap-6 text-[14px] font-semibold text-[#1e8e5a]">
                  <button type="button" onClick={() => { setStage("form"); setPin(""); }}>CANCEL</button>
                  <button type="button" disabled={pin.length < 4} onClick={complete} className="disabled:opacity-40">SEND</button>
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}
    </PortalShell>
  );
}

function Results({ visit }: { visit: Visit }) {
  return (
    <PortalShell title="Your lab results">
      <p className="mb-3 text-[13px] text-[#4a5a55]">Reviewed by {visit.doctor}. Each result has a short explanation in plain language.</p>
      <div className="space-y-2">
        {visit.labTests.map((test) => (
          <Card key={test.name}>
            <div className="flex items-start justify-between gap-2">
              <p className="text-[15px] font-semibold">{test.name}</p>
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${test.flag === "normal" ? "bg-[#e3f4ea] text-[#1e8e5a]" : "bg-[#fdf0dc] text-[#9a6200]"}`}>{test.flag === "normal" ? "Normal" : "Needs attention"}</span>
            </div>
            <p className="mt-1 text-[12px] text-[#6b7c76]">{test.plain}</p>
            <p className="mt-2 flex gap-1.5 text-[14px]">{test.flag === "normal" ? <CheckCircle2 className="h-4 w-4 shrink-0 text-[#1e8e5a]" /> : <CircleAlert className="h-4 w-4 shrink-0 text-[#9a6200]" />}{test.result}</p>
          </Card>
        ))}
      </div>
      <Card className="mt-3 border-l-4 border-gold">
        <p className="text-[12px] font-semibold uppercase tracking-wider text-gold">Note from your doctor</p>
        <p className="mt-1 text-[14px]">Nothing serious was found. Your sugar is a little high today, so cut down on sugary drinks and we will re-check it at your follow-up in 2 weeks.</p>
      </Card>
    </PortalShell>
  );
}

function Plan({ visit }: { visit: Visit }) {
  return (
    <PortalShell title="Your medication plan">
      <p className="mb-3 text-[13px] text-[#4a5a55]">From {visit.doctor}, agreed with the pharmacist for ticket {visit.ticket}.</p>
      <div className="space-y-2">
        {visit.meds.map((med) => (
          <Card key={med.name} className="flex gap-3">
            <Pill className="h-6 w-6 shrink-0 text-gold" />
            <div>
              <p className="text-[15px] font-semibold">{med.name}</p>
              <p className="text-[13px] text-[#4a5a55]">{med.dose}</p>
              <p className="text-[12px] text-[#6b7c76]">Quantity {med.qty}</p>
            </div>
          </Card>
        ))}
      </div>
    </PortalShell>
  );
}

function Balance({ visit }: { visit: Visit }) {
  return (
    <PortalShell title="Payments & balance">
      <Card className="bg-gura text-white">
        <p className="text-[12px] text-white/70">Available credit</p>
        <p className="text-[30px] font-semibold">{formatKes(visit.noShowCredit)}</p>
        <p className="text-[12px] text-white/70">From ticket {visit.ticket} (not present when called). Used automatically on your next bill.</p>
      </Card>
      <Card className="mt-3 text-[14px]">
        <p className="mb-1 text-[13px] font-semibold">Payments</p>
        {[
          { label: "Consultation", value: visit.consultationFee, paid: true },
          { label: `Lab tests (${visit.labRef})`, value: labTotal(visit), paid: paidRefs.has(visit.labRef) },
          { label: `Medicine (${visit.medRef})`, value: medTotal(visit), paid: paidRefs.has(visit.medRef) },
        ].map((row) => (
          <div key={row.label} className="flex justify-between border-b border-[#eef1f0] py-2 last:border-0">
            <span>{row.label}</span>
            <span className={row.paid ? "text-[#1e8e5a]" : "text-[#6b7c76]"}>{formatKes(row.value)} · {row.paid ? "Paid" : "Pending"}</span>
          </div>
        ))}
        <div className="flex justify-between pt-2"><span>Emergency amount owed</span><span>{formatKes(0)}</span></div>
      </Card>
    </PortalShell>
  );
}

function Rate({ visit }: { visit: Visit }) {
  const { reply } = usePhone();
  const [stars, setStars] = useState(0);
  const [done, setDone] = useState(ratings.get(visit.ticket) ?? null);
  if (done) {
    return (
      <PortalShell title="Thank you!">
        <Card className="text-center">
          <p className="text-[30px] text-gold">{"★".repeat(done)}{"☆".repeat(5 - done)}</p>
          <p className="mt-2 text-[14px]">Your feedback helps us make every visit better.</p>
        </Card>
      </PortalShell>
    );
  }
  return (
    <PortalShell title="How was your visit?">
      <Card className="text-center">
        <p className="text-[13px] text-[#4a5a55]">Ticket {visit.ticket} · {visit.doctor}</p>
        <div className="mt-3 flex justify-center gap-2">
          {[1, 2, 3, 4, 5].map((value) => (
            <button key={value} type="button" onClick={() => setStars(value)} aria-label={`${value} stars`}>
              <Star className={`h-9 w-9 ${value <= stars ? "fill-gold text-gold" : "text-[#c3cdca]"}`} />
            </button>
          ))}
        </div>
        <textarea placeholder="Anything we could do better? (optional)" className="mt-3 w-full rounded-lg border border-[#d5ddda] p-2 text-[14px] outline-none" rows={3} />
        <div className="mt-3">
          <PrimaryButton
            disabled={!stars}
            onClick={() => {
              ratings.set(visit.ticket, stars);
              setDone(stars);
              reply("browser", "rate", `rated:${stars}`);
            }}
          >
            Send rating
          </PrimaryButton>
        </div>
      </Card>
    </PortalShell>
  );
}

function DocumentView({ visit, id }: { visit: Visit; id: string }) {
  const owner = useOwner();
  const kind = id.split("-")[0];
  const titles: Record<string, string> = {
    ticket: "Visit ticket",
    receipt: "Payment receipt",
    results: "Laboratory report",
    plan: "Medication plan",
    summary: "Visit summary",
  };
  const title = titles[kind ?? ""] ?? "Document";
  let body: ReactNode;
  if (kind === "ticket") {
    body = (
      <div className="flex flex-col items-center">
        <p className="text-[22px] font-bold text-gura">{visit.ticket}</p>
        <QrCode seed={visit.ticket + owner.fullName} />
        <p className="text-[11px]">{formatAppointment(visit.appointmentAt)} · {visit.doctor} · {visit.room}</p>
      </div>
    );
  } else if (kind === "receipt") {
    const isLab = id.includes(visit.labRef);
    body = (
      <table className="w-full text-[11px]">
        <tbody>
          {(isLab ? visit.labTests : visit.meds).map((item) => (
            <tr key={item.name} className="border-b"><td className="py-1">{item.name}</td><td className="text-right">{formatKes(item.price)}</td></tr>
          ))}
          <tr className="font-bold"><td className="py-1">Total paid (M-Pesa)</td><td className="text-right">{formatKes(isLab ? labTotal(visit) : medTotal(visit))}</td></tr>
        </tbody>
      </table>
    );
  } else if (kind === "results") {
    body = visit.labTests.map((test) => (
      <p key={test.name} className="border-b py-1 text-[11px]"><b>{test.name}:</b> {test.result}</p>
    ));
  } else if (kind === "plan") {
    body = visit.meds.map((med) => (
      <p key={med.name} className="border-b py-1 text-[11px]"><b>{med.name}</b> (× {med.qty}): {med.dose}</p>
    ));
  } else {
    body = (
      <div className="space-y-1 text-[11px]">
        <p><b>Doctor:</b> {visit.doctor} ({visit.specialty})</p>
        <p><b>Tests:</b> {visit.labTests.map((test) => test.name).join(", ")}</p>
        <p><b>Medicines:</b> {visit.meds.map((med) => med.name).join(", ")}</p>
        <p><b>Follow-up:</b> re-check blood sugar in 2 weeks.</p>
      </div>
    );
  }
  return (
    <div className="min-h-full bg-[#525659] px-3 py-4">
      <div className="mb-2 flex items-center justify-between text-[12px] text-white">
        <span className="flex items-center gap-1"><FileText className="h-4 w-4" />{id}.pdf</span>
        <Download className="h-4 w-4" />
      </div>
      <div className="aspect-[1/1.414] w-full bg-white p-5 text-[#202124] shadow-xl">
        <div className="flex items-center gap-2 border-b-2 border-gura pb-2">
          <img src={GURA.logo} alt="" className="h-8 w-8 object-contain" />
          <div>
            <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-gold">Gura Hospital</p>
            <p className="text-[14px] font-semibold text-gura">{title}</p>
          </div>
        </div>
        <p className="mt-2 text-[10px] text-[#5f6368]">Patient: {owner.fullName} · Ticket {visit.ticket} · {new Date().toLocaleDateString("en-KE")}</p>
        <div className="mt-3">{body}</div>
        <p className="mt-6 text-[8px] text-[#9aa0a6]">Synthetic demo document generated by the Gura phone simulator.</p>
      </div>
      <p className="mt-2 text-center text-[11px] text-white/70">Page 1 of 1</p>
    </div>
  );
}
