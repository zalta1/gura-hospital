/**
 * Pure state machine for the in-phone wellness check (no React, no network).
 * Keep this file free of path aliases / runtime imports so `node --test` can run it directly.
 */
import type { WellnessAnswer, WellnessOption, WellnessQuestion } from "./types";

export type NormalizedOption = { value: string | number; label: string; label_sw?: string };

/** Used only if GET /care/wellness/questions is unavailable; mirrors the contract ids. */
export const FALLBACK_QUESTIONS: WellnessQuestion[] = [
  {
    id: "feeling",
    text: "Compared with your visit, how are you feeling?",
    text_sw: "Ukilinganisha na ziara yako, unajisikiaje?",
    type: "choice",
    options: [
      { value: "better", label: "Better", label_sw: "Nafuu" },
      { value: "same", label: "About the same", label_sw: "Vilevile" },
      { value: "worse", label: "Worse", label_sw: "Vibaya zaidi" },
    ],
  },
  { id: "pain", text: "How much pain do you have right now? (0 = none, 10 = worst)", text_sw: "Una maumivu kiasi gani sasa hivi?", type: "scale" },
  { id: "fever", text: "Have you had a fever?", text_sw: "Umekuwa na homa?", type: "yesno" },
  { id: "breathing", text: "Are you having difficulty breathing?", text_sw: "Unapata shida kupumua?", type: "yesno" },
  { id: "chest_pain", text: "Do you have chest pain?", text_sw: "Una maumivu ya kifua?", type: "yesno" },
  { id: "fainting", text: "Have you fainted or felt confused?", text_sw: "Umezimia au kuchanganyikiwa?", type: "yesno" },
  { id: "medicines", text: "Are you taking your medicines as prescribed?", text_sw: "Unatumia dawa zako kama ulivyoelekezwa?", type: "yesno" },
  {
    id: "notes",
    text: "Anything else you want your doctor to know? (optional)",
    text_sw: "Kuna jambo lingine ungependa daktari wako ajue? (si lazima)",
    type: "text",
  },
];

/** Max characters kept from a free-text answer. */
export const TEXT_ANSWER_MAX = 500;

const YES_NO: NormalizedOption[] = [
  { value: "yes", label: "Yes", label_sw: "Ndiyo" },
  { value: "no", label: "No", label_sw: "Hapana" },
];

function titleCase(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, " ");
}

function normalizeOption(o: WellnessOption): NormalizedOption {
  if (typeof o === "string") return { value: o, label: titleCase(o) };
  return { value: o.value, label: o.label ?? titleCase(String(o.value)), label_sw: o.label_sw };
}

/** Options to render as chips for a question (scale → 0..10, yesno → yes/no). */
export function optionsFor(q: WellnessQuestion): NormalizedOption[] {
  if (q.type === "text") return [];
  if (q.type === "scale") {
    return Array.from({ length: 11 }, (_, i) => ({ value: i, label: String(i) }));
  }
  if (q.type === "yesno") {
    return q.options && q.options.length ? q.options.map(normalizeOption) : YES_NO;
  }
  return (q.options ?? []).map(normalizeOption);
}

export type FlowState = {
  questions: WellnessQuestion[];
  index: number;
  answers: Record<string, WellnessAnswer>;
};

export function startFlow(questions: WellnessQuestion[]): FlowState {
  return { questions, index: 0, answers: {} };
}

export function currentQuestion(s: FlowState): WellnessQuestion | null {
  return s.questions[s.index] ?? null;
}

export function isComplete(s: FlowState): boolean {
  return s.questions.length > 0 && s.index >= s.questions.length;
}

export function isValidAnswer(q: WellnessQuestion, value: WellnessAnswer): boolean {
  if (q.type === "text") return typeof value === "string" && value.trim().length > 0;
  if (q.type === "scale") {
    return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 10;
  }
  return optionsFor(q).some((o) => String(o.value) === String(value));
}

/** Record an answer for the current question and advance. Invalid answers leave state unchanged. */
export function answer(s: FlowState, value: WellnessAnswer): FlowState {
  const q = currentQuestion(s);
  if (!q || !isValidAnswer(q, value)) return s;
  const v = q.type === "text" ? String(value).trim().slice(0, TEXT_ANSWER_MAX) : value;
  return { ...s, index: s.index + 1, answers: { ...s.answers, [q.id]: v } };
}

/** Whether the current question may be skipped (free-text questions are optional). */
export function canSkip(s: FlowState): boolean {
  return currentQuestion(s)?.type === "text";
}

/** Skip an optional (text) question: advance without recording an answer. */
export function skip(s: FlowState): FlowState {
  if (!canSkip(s)) return s;
  return { ...s, index: s.index + 1 };
}

/** Step back one question, dropping its previous answer. */
export function back(s: FlowState): FlowState {
  if (s.index === 0) return s;
  const prev = s.questions[s.index - 1];
  const answers = { ...s.answers };
  if (prev) delete answers[prev.id];
  return { ...s, index: s.index - 1, answers };
}

export function progress(s: FlowState): { step: number; total: number } {
  return { step: Math.min(s.index + 1, s.questions.length), total: s.questions.length };
}

/** Human label for an answer (used for the patient's own reply bubble). */
export function answerLabel(q: WellnessQuestion, value: WellnessAnswer): string {
  if (q.type === "scale") return `${value} / 10`;
  if (q.type === "text") return String(value).trim() || "Skipped";
  const opt = optionsFor(q).find((o) => String(o.value) === String(value));
  return opt ? opt.label : String(value);
}
