import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { BatteryFull, ChevronLeft, ClipboardCheck, HeartPulse, Send, Signal, Wifi, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { getWellnessQuestions, sendMyMessage, submitWellness } from "@/lib/care/api";
import type { CareMe, CareMessage, WellnessQuestion } from "@/lib/care/types";
import { errorText, initials, timeLabel } from "@/lib/care/format";
import {
  FALLBACK_QUESTIONS,
  answer,
  answerLabel,
  back,
  canSkip,
  currentQuestion,
  isComplete,
  optionsFor,
  progress,
  skip,
  startFlow,
  TEXT_ANSWER_MAX,
  type FlowState,
} from "@/lib/care/wellness-flow";

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function Bubble({
  side,
  children,
  time,
  tone = "default",
}: {
  side: "left" | "right";
  children: React.ReactNode;
  time?: string;
  tone?: "default" | "wellness" | "bot";
}) {
  return (
    <div className={cn("flex", side === "right" ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[80%] rounded-2xl px-3 py-2 text-[13px] leading-snug shadow-sm",
          side === "right"
            ? "rounded-br-sm bg-primary text-primary-foreground"
            : "rounded-bl-sm bg-white text-foreground",
          tone === "wellness" && "border border-gold/60 bg-gold/15 text-foreground",
          tone === "bot" && "border border-primary/15 bg-white",
        )}
      >
        <div className="whitespace-pre-wrap break-words">{children}</div>
        {time ? (
          <div
            className={cn(
              "mt-1 text-right text-[10px]",
              side === "right" && tone !== "wellness" ? "text-primary-foreground/70" : "text-muted-foreground",
            )}
          >
            {time}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function MessageBubble({ m }: { m: CareMessage }) {
  if (m.sender === "system") {
    return (
      <div className="flex justify-center">
        <span className="rounded-full bg-black/5 px-3 py-1 text-center text-[11px] text-muted-foreground">
          {m.body}
        </span>
      </div>
    );
  }
  if (m.kind === "wellness") {
    return (
      <Bubble side={m.sender === "patient" ? "right" : "left"} tone="wellness" time={timeLabel(m.created_at)}>
        <span className="mb-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-gold-foreground">
          <ClipboardCheck className="size-3.5" /> Wellness check
        </span>
        {m.body}
      </Bubble>
    );
  }
  return (
    <Bubble side={m.sender === "patient" ? "right" : "left"} time={timeLabel(m.created_at)}>
      {m.body}
    </Bubble>
  );
}

function QuestionText({ q }: { q: WellnessQuestion }) {
  return (
    <>
      <span className="font-medium">{q.text}</span>
      {q.text_sw ? <span className="mt-0.5 block text-[11px] italic text-muted-foreground">{q.text_sw}</span> : null}
    </>
  );
}

export function PhoneSimulator({ me, messages }: { me: CareMe | undefined; messages: CareMessage[] }) {
  const clock = useClock();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [flow, setFlow] = useState<FlowState | null>(null);
  const [freeText, setFreeText] = useState("");
  const [thanks, setThanks] = useState<{ body: string; at: string } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Patients only ever see sent, non-draft messages (server already filters; belt and braces).
  const visible = useMemo(
    () => messages.filter((m) => m.status === "sent" && m.kind !== "ai_draft"),
    [messages],
  );

  const questions = useQuery({
    queryKey: ["care", "wellness-questions"],
    queryFn: getWellnessQuestions,
    staleTime: Infinity,
    retry: 1,
  });

  const send = useMutation({
    mutationFn: (body: string) => sendMyMessage(body),
    onSuccess: async () => {
      setText("");
      await qc.invalidateQueries({ queryKey: ["care", "me", "messages"] });
    },
    onError: (e) => toast.error("Message not sent", { description: errorText(e) }),
  });

  const submit = useMutation({
    mutationFn: submitWellness,
    onSuccess: async (r) => {
      setFlow(null);
      setThanks({
        body: r.message || "Thanks, your doctor will review your answers.",
        at: new Date().toISOString(),
      });
      await qc.invalidateQueries({ queryKey: ["care", "me", "messages"] });
    },
    onError: (e) => toast.error("Could not submit wellness check", { description: errorText(e) }),
  });

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [visible.length, flow?.index, thanks, submit.isPending]);

  // Auto-submit once the last question is answered.
  useEffect(() => {
    if (flow && isComplete(flow) && !submit.isPending && !submit.isSuccess) submit.mutate(flow.answers);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow]);

  function startWellness() {
    const qs = questions.data && questions.data.length ? questions.data : FALLBACK_QUESTIONS;
    submit.reset();
    setThanks(null);
    setFreeText("");
    setFlow(startFlow(qs));
  }

  const q = flow ? currentQuestion(flow) : null;
  const doctorName = me?.doctor.name ?? "Your doctor";

  return (
    <div className="mx-auto w-full max-w-[370px]">
      <div className="relative rounded-[3rem] bg-neutral-900 p-3 shadow-2xl ring-1 ring-black/40">
        <div className="absolute left-1/2 top-3 z-10 h-6 w-28 -translate-x-1/2 rounded-b-2xl bg-neutral-900" />
        <div className="flex h-[720px] flex-col overflow-hidden rounded-[2.4rem] bg-[#ECE5DD]">
          {/* status bar */}
          <div className="flex items-center justify-between bg-primary px-6 pb-1 pt-2 text-[11px] font-medium text-primary-foreground">
            <span>{clock}</span>
            <span className="flex items-center gap-1">
              <Signal className="size-3" aria-hidden />
              <Wifi className="size-3" aria-hidden />
              <BatteryFull className="size-4" aria-hidden />
            </span>
          </div>
          {/* chat header */}
          <div className="flex items-center gap-2 bg-primary px-3 pb-3 pt-1 text-primary-foreground">
            <ChevronLeft className="size-5 opacity-80" aria-hidden />
            <div className="flex size-9 items-center justify-center rounded-full bg-gold text-sm font-semibold text-gold-foreground">
              {initials(doctorName)}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{doctorName}</p>
              <p className="truncate text-[11px] text-primary-foreground/70">
                {me?.doctor.specialty ?? "Gura Hospital"} · Gura Care Connect
              </p>
            </div>
            <HeartPulse className="size-5 text-gold" aria-hidden />
          </div>

          {/* messages */}
          <div ref={scrollRef} className="flex-1 space-y-2 overflow-y-auto px-3 py-3">
            <div className="flex justify-center">
              <span className="rounded-md bg-[#FFF5C4] px-3 py-1 text-center text-[10px] text-neutral-700">
                Messages are reviewed by your care team. For emergencies call 999 or go to the nearest hospital.
              </span>
            </div>
            {visible.length === 0 ? (
              <p className="pt-8 text-center text-xs text-muted-foreground">No messages yet. Say hello 👋</p>
            ) : (
              visible.map((m) => <MessageBubble key={m.id} m={m} />)
            )}

            {flow ? (
              <>
                <Bubble side="left" tone="bot">
                  <span className="font-medium">Quick wellness check 🩺</span>
                  <span className="mt-0.5 block text-[11px] italic text-muted-foreground">
                    Ukaguzi mfupi wa afya — maswali {flow.questions.length}
                  </span>
                </Bubble>
                {flow.questions.slice(0, flow.index).map((pq) => (
                  <div key={pq.id} className="space-y-2">
                    <Bubble side="left" tone="bot">
                      <QuestionText q={pq} />
                    </Bubble>
                    <Bubble side="right">{answerLabel(pq, flow.answers[pq.id] ?? "")}</Bubble>
                  </div>
                ))}
                {q ? (
                  <Bubble side="left" tone="bot">
                    <QuestionText q={q} />
                  </Bubble>
                ) : null}
                {isComplete(flow) && submit.isPending ? (
                  <p className="text-center text-[11px] text-muted-foreground">Sending your answers…</p>
                ) : null}
              </>
            ) : null}

            {thanks ? (
              <Bubble side="left" tone="bot" time={timeLabel(thanks.at)}>
                {thanks.body}
                <span className="mt-0.5 block text-[11px] italic text-muted-foreground">
                  Asante, daktari wako atakagua majibu yako.
                </span>
              </Bubble>
            ) : null}
          </div>

          {/* answer chips / composer */}
          {flow && q ? (
            <div className="border-t border-black/10 bg-white/90 px-3 py-2">
              <div className="mb-1.5 flex items-center justify-between text-[10px] text-muted-foreground">
                <span>
                  Question {progress(flow).step} of {progress(flow).total}
                </span>
                <span className="flex gap-2">
                  {flow.index > 0 ? (
                    <button type="button" className="underline" onClick={() => setFlow(back(flow))}>
                      Back
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="flex items-center gap-0.5 underline"
                    onClick={() => setFlow(null)}
                  >
                    <X className="size-3" /> Cancel
                  </button>
                </span>
              </div>
              {q.type === "text" ? (
                <form
                  className="space-y-1.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!freeText.trim()) return;
                    setFlow(answer(flow, freeText));
                    setFreeText("");
                  }}
                >
                  <label htmlFor="care-wellness-text" className="sr-only">
                    {q.text}
                  </label>
                  <textarea
                    id="care-wellness-text"
                    value={freeText}
                    onChange={(e) => setFreeText(e.target.value)}
                    maxLength={TEXT_ANSWER_MAX}
                    rows={2}
                    placeholder="Type here (optional) · Andika hapa (si lazima)"
                    className="w-full resize-none rounded-xl border border-black/10 bg-white px-3 py-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                  />
                  <div className="flex justify-end gap-1.5">
                    {canSkip(flow) ? (
                      <button
                        type="button"
                        onClick={() => {
                          setFreeText("");
                          setFlow(skip(flow));
                        }}
                        className="rounded-full border border-black/15 bg-white px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-black/5"
                      >
                        Skip <span className="text-[10px] opacity-70">/ Ruka</span>
                      </button>
                    ) : null}
                    <button
                      type="submit"
                      disabled={!freeText.trim()}
                      className="flex items-center gap-1 rounded-full bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-40"
                    >
                      <Send className="size-3" /> Send <span className="text-[10px] opacity-70">/ Tuma</span>
                    </button>
                  </div>
                </form>
              ) : null}
              <div className={cn("flex flex-wrap gap-1.5", q.type === "scale" && "grid grid-cols-6", q.type === "text" && "hidden")}>
                {optionsFor(q).map((o) => (
                  <button
                    key={String(o.value)}
                    type="button"
                    onClick={() => setFlow(answer(flow, o.value))}
                    className={cn(
                      "rounded-full border border-primary/30 bg-white px-3 py-1.5 text-xs font-medium text-primary transition hover:bg-primary hover:text-primary-foreground",
                      q.type === "scale" && "px-0",
                      q.type === "scale" && Number(o.value) >= 8 && "border-destructive/30",
                    )}
                  >
                    {o.label}
                    {o.label_sw ? <span className="ml-1 text-[10px] opacity-70">/ {o.label_sw}</span> : null}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="border-t border-black/10 bg-[#F6F6F6] px-2 pb-4 pt-2">
              <button
                type="button"
                onClick={startWellness}
                disabled={submit.isPending}
                className="mb-2 flex w-full items-center justify-center gap-1.5 rounded-full bg-gold/90 py-1.5 text-xs font-semibold text-gold-foreground shadow-sm hover:bg-gold disabled:opacity-50"
              >
                <ClipboardCheck className="size-3.5" /> Wellness check · Ukaguzi wa afya
              </button>
              <form
                className="flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const body = text.trim();
                  if (body) send.mutate(body);
                }}
              >
                <label htmlFor="care-phone-input" className="sr-only">
                  Message your doctor
                </label>
                <input
                  id="care-phone-input"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Message"
                  autoComplete="off"
                  className="h-9 flex-1 rounded-full border border-black/10 bg-white px-4 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                />
                <button
                  type="submit"
                  aria-label="Send"
                  disabled={!text.trim() || send.isPending}
                  className="flex size-9 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-40"
                >
                  <Send className="size-4" />
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
