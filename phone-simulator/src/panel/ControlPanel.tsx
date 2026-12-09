import { FastForward, Lock, LogOut, Moon, Pause, Play, RotateCcw, SkipForward, Square, Sun, Unlock, Zap } from "lucide-react";
import { useState } from "react";
import { GURA } from "@/core/identity";
import { usePhone } from "@/core/store";
import type { ReplyChannel } from "@/core/types";
import { useAuth } from "@/lib/auth";
import { useOwner } from "@/os/useOwner";
import { scenarios } from "@/scenarios";
import { buildContext } from "@/scenarios/visit";

const SCOPE_LABEL = {
  agreed: { text: "Agreed SMS", className: "bg-emerald-500/15 text-emerald-300" },
  mixed: { text: "Agreed SMS + demo", className: "bg-sky-500/15 text-sky-300" },
  demo: { text: "Demo only", className: "bg-amber-500/15 text-amber-300" },
} as const;

function Section({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#d4a94f]">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}

export function ControlPanel() {
  const { state, dispatch, engine, engineState, transportName, reply, sendSms, sendWhatsApp, clearLog, embedded } = usePhone();
  const { patient, signOut } = useAuth();
  const owner = useOwner();
  const running = engineState.status !== "idle" && engineState.status !== "done";

  function quickReply(text: string) {
    const channels = engineState.waiting?.channels ?? [];
    if (channels.includes("sms")) sendSms(GURA.smsThreadId, text);
    else if (channels.includes("whatsapp")) sendWhatsApp(GURA.whatsappChatId, text);
    else reply((channels[0] ?? "sms") as ReplyChannel, channels[0] === "call" ? (state.calls.active?.id ?? "call") : "panel", text);
  }

  return (
    <div className="space-y-3 text-[13px] text-white/85">
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
          <img src="/gura-logo.png" alt="" className="h-9 w-9 rounded-lg bg-white object-contain" />
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#d4a94f]">Gura Hospital</p>
            <p className="text-[15px] font-semibold text-white">Phone simulator</p>
          </div>
        </div>
        <span className="rounded-full border border-white/15 px-2 py-0.5 font-mono text-[10px] text-white/60" title="Active transport">{transportName}</span>
      </div>

      <Section title="Patient">
        <p className="text-white">{owner.fullName}</p>
        <p className="text-[12px] text-white/60">
          {owner.phone} · {patient ? "signed in (live record)" : state.owner ? "demo patient" : "not signed in · using demo data"}
        </p>
        {owner.nextAppointment ? <p className="mt-1 text-[12px] text-white/60">Next appointment from record: {new Date(owner.nextAppointment.at).toLocaleString()}</p> : null}
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={() => dispatch({ type: state.locked ? "UNLOCK" : "LOCK" })} className="flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 hover:bg-white/15">
            {state.locked ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}{state.locked ? "Unlock" : "Lock phone"}
          </button>
          {patient || state.owner ? (
            <button
              type="button"
              onClick={() => {
                void signOut();
                dispatch({ type: "SET_OWNER", owner: null });
                dispatch({ type: "LOCK" });
              }}
              className="flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 hover:bg-white/15"
            >
              <LogOut className="h-3.5 w-3.5" />Sign out
            </button>
          ) : null}
          <button type="button" onClick={() => dispatch({ type: "SET_THEME", theme: state.theme === "dark" ? "light" : "dark" })} className="flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 hover:bg-white/15">
            {state.theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}{state.theme === "dark" ? "Light" : "Dark"} mode
          </button>
        </div>
      </Section>

      <Section
        title="Scenarios"
        right={
          <div className="flex rounded-lg bg-white/10 p-0.5 text-[11px]">
            {[1, 2, 5].map((speed) => (
              <button key={speed} type="button" onClick={() => engine.setSpeed(speed)} className={`rounded-md px-2 py-0.5 ${engineState.speed === speed ? "bg-white text-black" : ""}`}>
                {speed}×
              </button>
            ))}
          </div>
        }
      >
        {engineState.status !== "idle" ? (
          <div className="mb-3 rounded-xl border border-white/10 bg-black/30 p-3">
            <div className="flex items-center justify-between">
              <p className="font-semibold text-white">{engineState.scenarioTitle}</p>
              <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] capitalize">{engineState.status} · {engineState.sent} sent</span>
            </div>
            {engineState.waiting ? (
              <div className="mt-2 rounded-lg bg-[#d4a94f]/15 p-2 text-[12px] text-[#f3d79a]">
                <p>⏳ {engineState.waiting.hint}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {engineState.waiting.quickReplies.map((text) => (
                    <button key={text} type="button" onClick={() => quickReply(text)} className="rounded-md bg-white/15 px-2 py-0.5 font-mono hover:bg-white/25">{text}</button>
                  ))}
                  <button type="button" onClick={() => engine.skipWait()} className="rounded-md bg-white/10 px-2 py-0.5 hover:bg-white/20">skip (no reply)</button>
                </div>
              </div>
            ) : null}
            <div className="mt-2 flex gap-2">
              {engineState.status === "paused" ? (
                <button type="button" onClick={() => engine.resume()} className="flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 hover:bg-white/20"><Play className="h-3.5 w-3.5" />Resume</button>
              ) : running ? (
                <button type="button" onClick={() => engine.pause()} className="flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 hover:bg-white/20"><Pause className="h-3.5 w-3.5" />Pause</button>
              ) : null}
              <button type="button" disabled={engineState.status !== "paused"} onClick={() => engine.step()} className="flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 hover:bg-white/20 disabled:opacity-40" title="Run until the next message, then pause"><SkipForward className="h-3.5 w-3.5" />Step</button>
              <button type="button" onClick={() => engine.stop()} className="flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 hover:bg-white/20"><Square className="h-3.5 w-3.5" />{running ? "Stop" : "Clear"}</button>
            </div>
          </div>
        ) : null}
        <div className="space-y-2">
          {scenarios.map((scenario) => {
            const scope = SCOPE_LABEL[scenario.scope];
            const active = engineState.scenarioId === scenario.id && running;
            return (
              <div key={scenario.id} className={`flex items-start gap-3 rounded-xl border p-3 ${active ? "border-[#d4a94f]/60 bg-[#d4a94f]/10" : "border-white/10"}`}>
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-white">{scenario.title}</p>
                  <p className="text-[12px] text-white/55">{scenario.description}</p>
                  <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] ${scope.className}`}>{scope.text}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void engine.play(scenario, buildContext(owner))}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#d4a94f] text-black hover:brightness-110"
                  aria-label={`Play ${scenario.title}`}
                >
                  <Play className="h-4 w-4 fill-black" />
                </button>
              </div>
            );
          })}
        </div>
        <p className="mt-2 text-[11px] text-white/45">Tip: patient replies (SMS "1"/"2", keypad digits, payment and rating pages) branch the running scenario.</p>
      </Section>

      <ManualTrigger />

      <Section title="Phone">
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => { engine.stop(); dispatch({ type: "RESET", embedded }); }} className="flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 hover:bg-white/15"><RotateCcw className="h-3.5 w-3.5" />Reset phone</button>
          <button type="button" onClick={clearLog} className="rounded-lg bg-white/10 px-3 py-1.5 hover:bg-white/15">Clear log</button>
        </div>
        <p className="mt-2 text-[11px] text-white/45">Gestures: swipe up on the home bar to go home, a long swipe or double-click opens recent apps, swipe right from the left edge to go back.</p>
      </Section>
    </div>
  );
}

function ManualTrigger() {
  const { engine, transportName } = usePhone();
  const [channel, setChannel] = useState<"sms" | "whatsapp" | "email" | "call">("sms");
  const [subject, setSubject] = useState("A message from Gura Hospital");
  const [text, setText] = useState("Gura Hospital: GH-2026-0142 will be called in about 5 minutes. Please go to Consultation room 4.");
  const scripted = transportName.includes("scripted");

  function send() {
    const body = text.trim();
    if (!body) return;
    if (channel === "sms") engine.emit({ type: "sms", threadId: GURA.smsThreadId, body });
    else if (channel === "whatsapp") engine.emit({ type: "whatsapp", chatId: GURA.whatsappChatId, content: { kind: "text", text: body } });
    else if (channel === "email")
      engine.emit({ type: "email", email: { from: { name: GURA.name, address: GURA.email }, subject, category: "primary", preheader: body.slice(0, 90), body: { kind: "branded", heading: subject, paragraphs: body.split(/\n+/) } } });
    else engine.emit({ type: "call", caller: { name: GURA.name, number: GURA.phone }, script: { lines: body.split(/(?<=[.!?])\s+/) } });
  }

  return (
    <Section title="Send now">
      <div className="mb-2 grid grid-cols-4 gap-1 rounded-lg bg-white/10 p-0.5 text-[12px]">
        {(["sms", "whatsapp", "email", "call"] as const).map((value) => (
          <button key={value} type="button" onClick={() => setChannel(value)} className={`rounded-md py-1 capitalize ${channel === value ? "bg-white text-black" : ""}`}>
            {value === "sms" ? "SMS" : value === "whatsapp" ? "WhatsApp" : value}
          </button>
        ))}
      </div>
      {channel === "email" ? <input value={subject} onChange={(event) => setSubject(event.target.value)} className="mb-2 w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 outline-none" placeholder="Subject" /> : null}
      <textarea value={text} onChange={(event) => setText(event.target.value)} rows={3} className="w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 outline-none" placeholder={channel === "call" ? "What the caller says" : "Message text (links to portal.gurahospital.co.ke open in Chrome)"} />
      <button type="button" disabled={!scripted} onClick={send} className="mt-2 flex items-center gap-1.5 rounded-lg bg-[#d4a94f] px-3 py-1.5 font-semibold text-black disabled:opacity-40">
        {channel === "call" ? <Zap className="h-3.5 w-3.5" /> : <FastForward className="h-3.5 w-3.5" />}
        {channel === "call" ? "Ring the phone" : "Deliver to phone"}
      </button>
    </Section>
  );
}
