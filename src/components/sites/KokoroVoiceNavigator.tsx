/**
 * Backup navigator: scripted intake with Kokoro TTS + browser speech recognition.
 * Used automatically when the ElevenLabs agent cannot start (missing key, quota, network).
 */
import { CheckCircle2, Mic, MicOff, PhoneOff, Volume2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { createVoiceClientTools } from "@/lib/voice/client-tools";
import {
  resetIntakeSession,
  seedIntakeFromForm,
  intakeComplete,
  matchInsurance,
  getIntakeSession,
  patchIntakeSession,
  missingFields,
  type IntakeFieldKey,
  type IntakeRecord,
} from "@/lib/voice/intake";
import { createSpeechListener, kokoroVoice } from "@/lib/voice/kokoro";
import { VoiceOrb, type VoicePhase } from "./VoiceOrb";

type Caption = { role: "user" | "agent"; text: string };

const EMPTY = new Uint8Array(64);

const PHASE_LABEL: Record<VoicePhase, string> = {
  connecting: "Connecting",
  listening: "Listening",
  speaking: "Navigator speaking (Kokoro TTS)",
  thinking: "Thinking",
};

/**
 * Spoken question for each intake field. nextAskHint() returns instructions meant for
 * an LLM ("Ask about ... One or two questions only."); the scripted Kokoro navigator was
 * reading those instructions aloud and never moving on. These are what a patient hears.
 */
const SPOKEN_QUESTION: Record<IntakeFieldKey, string> = {
  reason: "What's bringing you in today?",
  clinical_followup:
    "How long has this been going on, how bad is it, and is it getting worse?",
  specialty:
    "Do you know which specialty you'd like to see, for example heart, orthopedics, or primary care? It's fine if you're not sure.",
  insurance:
    "Do you have insurance? If so, what's the name of your plan? Self-pay is fine too.",
  visit_preference:
    "Would you like an in-person visit at Fairmont Ridge or Alder Bay, or a telehealth video visit?",
  full_name: "Can I get your full name, please?",
  date_of_birth: "What's your date of birth?",
  email: "What's the best email address for you?",
  phone: "And what's the best phone number to reach you?",
};

const QUESTION_RE =
  /\?\s*$|^(what|when|where|which|who|why|how|do you|does|are you|is there|is it|can i|can you|could you|will you)\b/i;

function normalizeEmail(text: string): string {
  return text
    .toLowerCase()
    .replace(/^(my )?(e-?mail( address)? is)\s*/i, "")
    .replace(/\s+at\s+/g, "@")
    .replace(/\s+dot\s+/g, ".")
    .replace(/\s+/g, "");
}

/** Fill the field we just asked about (plus anything obvious volunteered in the same breath). */
function extractIntakePatch(
  text: string,
  asked: IntakeFieldKey | null,
  current: IntakeRecord,
): Partial<Record<IntakeFieldKey, string>> {
  const lowered = text.toLowerCase();
  const patch: Partial<Record<IntakeFieldKey, string>> = {};
  const target = asked ?? missingFields(current)[0] ?? null;

  if (target === "insurance") {
    const match = matchInsurance(text.replace(/self\s+pay/i, "self-pay"));
    patch.insurance = match.matched || text;
  } else if (target === "email") {
    patch.email = normalizeEmail(text);
  } else if (target === "phone") {
    const digits = text.replace(/\D/g, "");
    patch.phone = digits.length >= 7 ? digits : text;
  } else if (target === "full_name") {
    patch.full_name = text
      .replace(/^(my name is|i am|i'm|it's|this is)\s+/i, "")
      .replace(/[.!]$/, "");
  } else if (target) {
    patch[target] = text;
  }

  // Volunteered details, only for fields still empty.
  if (
    target !== "visit_preference" &&
    !current.visit_preference &&
    /telehealth|video|virtual|fairmont|alder|in-?person/i.test(text)
  ) {
    patch.visit_preference = text;
  }
  if (
    target !== "insurance" &&
    !current.insurance &&
    /self-?pay|no insurance|uninsured|cedarline|northstar|blue harbor|meridian|medicaid/i.test(
      lowered,
    )
  ) {
    patch.insurance =
      matchInsurance(text.replace(/self\s+pay/i, "self-pay")).matched || text;
  }
  return patch;
}

type VoiceFormContext = {
  doctorSlug?: string;
  doctorName?: string;
  reason?: string;
  insurance?: string;
  preferredSpecialty?: string;
  visitPreference?: string;
  fullName?: string;
  email?: string;
  phone?: string;
  dateOfBirth?: string;
};

export interface KokoroVoiceNavigatorProps {
  open: boolean;
  /** book-appointment.tsx passes onOpenChange; older callers pass onClose. Support both. */
  onClose?: () => void;
  onOpenChange?: (open: boolean) => void;
  formContext?: VoiceFormContext;
  onFormContextChange?: (patch: Partial<VoiceFormContext>) => void;
  onCallComplete?: (conversationId: string) => void;
}

export function KokoroVoiceNavigator(props: KokoroVoiceNavigatorProps) {
  if (!props.open) return null;
  return <VoiceNavigatorInner {...props} />;
}

function VoiceNavigatorInner({
  onClose,
  onOpenChange,
  formContext,
  onFormContextChange,
  onCallComplete,
}: KokoroVoiceNavigatorProps) {
  const [phase, setPhase] = useState<VoicePhase>("connecting");
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [outcome, setOutcome] = useState<"active" | "submitted" | "incomplete">(
    "active",
  );
  const [entered, setEntered] = useState(false);

  const sessionIdRef = useRef<string>(crypto.randomUUID());
  const speechListenerRef = useRef<ReturnType<
    typeof createSpeechListener
  > | null>(null);
  const bookedRef = useRef(false);
  const isMutedRef = useRef(false);
  const busyRef = useRef(false);
  const askedRef = useRef<IntakeFieldKey | null>(null);
  const handleUserSpeechRef = useRef<(text: string, isFinal: boolean) => void>(
    () => {},
  );

  // Client tools bridge for booking and intake
  const clientTools = useMemo(() => {
    return createVoiceClientTools({
      getConversationId: () => sessionIdRef.current,
      getSessionId: () => sessionIdRef.current,
      getDoctorSlug: () => formContext?.doctorSlug ?? "",
      onBookingSuccess: () => {
        bookedRef.current = true;
      },
    });
  }, [formContext?.doctorSlug]);

  const speakAgent = useCallback(async (text: string) => {
    setPhase("speaking");
    setCaptions((prev) =>
      [...prev.slice(-3), { role: "agent" as const, text }].slice(-3),
    );

    // Temporarily pause speech listener to avoid echo feedback
    speechListenerRef.current?.stop();

    await kokoroVoice.speak(text, {
      voice: "af_heart",
      speed: 1.05,
      onEnd: () => {
        if (!isMutedRef.current) {
          speechListenerRef.current?.start();
        }
        setPhase("listening");
      },
      onError: () => {
        if (!isMutedRef.current) {
          speechListenerRef.current?.start();
        }
        setPhase("listening");
      },
    });
  }, []);

  const handleUserSpeech = useCallback(
    async (text: string, isFinal: boolean) => {
      if (!isFinal || !text.trim()) return;
      // Ignore speech that arrives while we're still answering the previous turn.
      if (busyRef.current) return;
      busyRef.current = true;
      try {
        setCaptions((prev) =>
          [...prev.slice(-3), { role: "user" as const, text }].slice(-3),
        );
        setPhase("thinking");

        // Check emergency phrases immediately
        const lowered = text.toLowerCase();
        if (
          lowered.includes("chest pain") ||
          lowered.includes("cannot breathe") ||
          lowered.includes("can't breathe") ||
          lowered.includes("stroke") ||
          lowered.includes("suicid")
        ) {
          // Really alert staff: writes an emergency_flags row (Supabase) and the local demo activity feed.
          try {
            await clientTools.flag_emergency({ reason: text });
          } catch {
            setError(
              "Could not flag the emergency to staff. Please call 911 now.",
            );
          }
          await speakAgent(
            "Your message describes an emergency. Please hang up and dial 911 or visit the nearest emergency department immediately. I have flagged our on-call team.",
          );
          return;
        }

        // Patient asked a question: the scripted navigator cannot answer free-form
        // questions yet, so don't store it as an intake answer; acknowledge and re-ask.
        if (QUESTION_RE.test(text.trim())) {
          const pending =
            askedRef.current ??
            missingFields(getIntakeSession(sessionIdRef.current))[0];
          await speakAgent(
            `That's a good question. I can't answer that on this line yet, but I'll note it and a navigator will follow up with you.${pending ? " " + SPOKEN_QUESTION[pending] : ""}`,
          );
          return;
        }

        // Route the answer into the field we just asked about
        const currentIntake = getIntakeSession(sessionIdRef.current);
        const patch = extractIntakePatch(text, askedRef.current, currentIntake);

        patchIntakeSession(sessionIdRef.current, patch);
        const updated = getIntakeSession(sessionIdRef.current);
        onFormContextChange?.(patch as Partial<VoiceFormContext>);

        if (intakeComplete(updated)) {
          bookedRef.current = true;
          askedRef.current = null;
          await speakAgent(
            "Thank you! We have collected all your intake information. Your visit request has been recorded for staff scheduling.",
          );
          setOutcome("submitted");
          onCallComplete?.(sessionIdRef.current);
          return;
        }

        const askedBefore = askedRef.current;
        const nextField = missingFields(updated)[0] ?? "reason";
        askedRef.current = nextField;
        let reply = `Got it. ${SPOKEN_QUESTION[nextField]}`;
        if (askedBefore && nextField === askedBefore) {
          reply = `Sorry, I didn't quite catch that. ${SPOKEN_QUESTION[nextField]}`;
        }
        if (patch.insurance) {
          const insCheck = matchInsurance(patch.insurance);
          const note =
            insCheck.status === "unknown"
              ? `I don't see ${patch.insurance} on our published plan list, but a navigator will verify your coverage.`
              : insCheck.note;
          reply = `${note} ${SPOKEN_QUESTION[nextField]}`;
        } else if (patch.reason && nextField === "clinical_followup") {
          reply = `I'm sorry you're dealing with that. ${SPOKEN_QUESTION[nextField]}`;
        }

        await speakAgent(reply);
      } finally {
        busyRef.current = false;
      }
    },
    [speakAgent, onFormContextChange, onCallComplete, clientTools],
  );
  handleUserSpeechRef.current = (t, isFinal) => {
    void handleUserSpeech(t, isFinal);
  };

  useEffect(() => {
    const t = window.setTimeout(() => setEntered(true), 20);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    sessionIdRef.current = crypto.randomUUID();
    // React StrictMode runs this effect twice in dev; don't show the greeting twice.
    setCaptions([]);
    resetIntakeSession(sessionIdRef.current, seedIntakeFromForm(formContext));

    const listener = createSpeechListener({
      onTranscript: (t, isFinal) => {
        handleUserSpeechRef.current(t, isFinal);
      },
      onError: (err: any) => {
        if (
          err?.error &&
          err.error !== "no-speech" &&
          err.error !== "aborted"
        ) {
          setError("Microphone recognition error: " + err.error);
        }
      },
    });

    speechListenerRef.current = listener;
    listener.start();
    setPhase("listening");

    // Initial greeting via Kokoro; it asks the first intake question that is still missing.
    kokoroVoice.unlock();
    const firstMissing =
      missingFields(getIntakeSession(sessionIdRef.current))[0] ?? null;
    askedRef.current = firstMissing;
    const opener = formContext?.doctorName
      ? `Hello, I'm the Gura Hospital care navigator. I see you'd like to book an appointment with ${formContext.doctorName}.`
      : "Hello, I'm the Gura Hospital care navigator.";
    const firstQuestion =
      firstMissing === "reason"
        ? formContext?.doctorName
          ? "What is the primary reason for your visit?"
          : "How can we help you today?"
        : firstMissing
          ? SPOKEN_QUESTION[firstMissing]
          : "How can we help you today?";
    const greeting = `${opener} ${firstQuestion}`;

    void speakAgent(greeting);

    return () => {
      listener.stop();
      kokoroVoice.stop();
    };
  }, []);

  const toggleMute = () => {
    if (isMuted) {
      isMutedRef.current = false;
      speechListenerRef.current?.start();
      setIsMuted(false);
    } else {
      isMutedRef.current = true;
      speechListenerRef.current?.stop();
      setIsMuted(true);
    }
  };

  const hangup = () => {
    speechListenerRef.current?.stop();
    kokoroVoice.stop();
    // Previously called onClose(), which the booking page never passes -> "onClose is not a function".
    if (onClose) onClose();
    else onOpenChange?.(false);
  };

  const dummyBins = useMemo(
    () =>
      new Uint8Array(64).fill(
        phase === "speaking" ? 120 : phase === "listening" ? 40 : 0,
      ),
    [phase],
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Voice care navigator"
      className={`fixed inset-0 z-50 flex flex-col bg-navy text-primary-foreground transition-opacity duration-300 ${
        entered ? "opacity-100" : "opacity-0"
      }`}
    >
      <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
        <div>
          <h2 className="font-serif text-lg text-primary-foreground flex items-center gap-2">
            <Volume2 className="size-4 text-gold" />
            Gura Voice Navigator
            <span className="text-xs bg-gold/20 text-gold px-2 py-0.5 rounded-full font-sans">
              Kokoro TTS
            </span>
          </h2>
          <p className="text-xs text-primary-foreground/60">
            Open-weight voice assistant · No API credit limits
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={hangup}
          className="text-primary-foreground/80 hover:text-white"
        >
          Close
        </Button>
      </div>

      <div className="flex-1 flex flex-col items-center justify-center px-6">
        {outcome === "submitted" ? (
          <div className="text-center space-y-4 max-w-md">
            <CheckCircle2 className="size-16 text-emerald-400 mx-auto" />
            <h3 className="font-serif text-2xl">Intake Submitted</h3>
            <p className="text-sm text-primary-foreground/75">
              Your appointment request and details have been recorded. Our team
              will contact you shortly with confirmed times.
            </p>
            <Button
              variant="gold"
              size="pillLg"
              onClick={hangup}
              className="mt-4"
            >
              Return to booking form
            </Button>
          </div>
        ) : (
          <>
            <VoiceOrb
              phase={phase}
              getInputBins={() => dummyBins}
              getOutputBins={() => dummyBins}
              isMuted={isMuted}
            />

            <p className="mt-6 text-sm font-medium tracking-wide uppercase text-gold">
              {PHASE_LABEL[phase]}
            </p>

            {error && (
              <p className="mt-2 text-xs text-red-400 bg-red-950/40 px-3 py-1 rounded">
                {error}
              </p>
            )}

            <div className="mt-8 w-full max-w-xl space-y-2 bg-white/5 rounded-xl p-4 min-h-[100px] border border-white/10">
              {captions.length === 0 ? (
                <p className="text-center text-sm text-primary-foreground/50 py-4">
                  Listening for your speech... Speak naturally.
                </p>
              ) : (
                captions.map((c, i) => (
                  <p key={i} className="text-sm leading-relaxed">
                    <span className="font-semibold text-gold mr-2">
                      {c.role === "agent" ? "Navigator:" : "You:"}
                    </span>
                    <span
                      className={
                        c.role === "agent"
                          ? "text-primary-foreground/90"
                          : "text-white"
                      }
                    >
                      {c.text}
                    </span>
                  </p>
                ))
              )}
            </div>
          </>
        )}
      </div>

      {outcome === "active" && (
        <div className="flex items-center justify-center gap-4 pb-10">
          <Button
            type="button"
            size="pillLg"
            variant="outlineLight"
            onClick={toggleMute}
            aria-pressed={isMuted}
          >
            {isMuted ? (
              <MicOff className="size-4" />
            ) : (
              <Mic className="size-4" />
            )}
            {isMuted ? "Unmute" : "Mute mic"}
          </Button>
          <Button type="button" size="pillLg" variant="gold" onClick={hangup}>
            <PhoneOff className="size-4" />
            End call
          </Button>
        </div>
      )}
    </div>
  );
}
