/**
 * Demo-mode reply triage (keyword rules, client-safe).
 *
 * The live version runs server-side (replies.server.ts in the integration
 * plan). Either way the output is a routing classification for staff — it is
 * NOT a diagnosis, and the system never gives medical advice: red flags get
 * the fixed emergency instruction, concerns get the approved "a nurse will
 * call" template, and questions become drafts that staff must approve.
 */
import type { AlertSeverity, Intent, Sentiment } from "@/lib/trackb/types";

export type ReplyClassification = {
  intent: Intent;
  sentiment: Sentiment;
  redFlag: boolean;
  /** Short plain-language note of what matched, for the alert reason. */
  matched: string | null;
  alertSeverity: AlertSeverity | null;
};

const RED_FLAGS = [
  "chest pain",
  "can't breathe",
  "cannot breathe",
  "can not breathe",
  "short of breath",
  "unconscious",
  "fainted",
  "passed out",
  "heavy bleeding",
  "bleeding a lot",
  "seizure",
  "suicid",
  // Swahili
  "maumivu ya kifua",
  "siwezi kupumua",
  "nimezimia",
  "kuzimia",
  "damu nyingi",
  "degedege",
  // Spanish
  "dolor de pecho",
  "no puedo respirar",
  "me desmayé",
  "desmay",
  "sangrado",
  "convulsi",
];

const CONCERNS = [
  "dizzy",
  "pain",
  "fever",
  "vomit",
  "swelling",
  "swollen",
  "worse",
  "headache",
  "bleeding",
  "not well",
  "unwell",
  "sick",
  // Swahili
  "kizunguzungu",
  "maumivu",
  "homa",
  "kutapika",
  "nimevimba",
  "uvimbe",
  "sijisikii vizuri",
  "kichwa kinauma",
  "mgonjwa",
  // Spanish
  "mareo",
  "mareada",
  "mareado",
  "dolor",
  "fiebre",
  "vómito",
  "vomito",
  "hinchaz",
  "peor",
];

const POSITIVE = [
  "better",
  "fine",
  "good",
  "well",
  "great",
  "thank",
  "vizuri",
  "sawa",
  "asante",
  "nzuri",
  "mejor",
  "bien",
  "gracias",
];

function findMatch(text: string, list: string[]) {
  return list.find((k) => text.includes(k)) ?? null;
}

export function classifyReply(raw: string): ReplyClassification {
  const text = raw.trim().toLowerCase();

  const red = findMatch(text, RED_FLAGS);
  if (red) {
    return {
      intent: "emergency",
      sentiment: "emergency",
      redFlag: true,
      matched: red,
      alertSeverity: "emergency",
    };
  }
  if (text === "stop" || text === "acha" || text === "baja") {
    return {
      intent: "stop",
      sentiment: "neutral",
      redFlag: false,
      matched: null,
      alertSeverity: null,
    };
  }
  if (text === "1") {
    return {
      intent: "book",
      sentiment: "neutral",
      redFlag: false,
      matched: null,
      alertSeverity: null,
    };
  }
  if (text === "2") {
    return {
      intent: "nurse_call",
      sentiment: "neutral",
      redFlag: false,
      matched: null,
      alertSeverity: "medium",
    };
  }
  const concern = findMatch(text, CONCERNS);
  // "pain" also appears in "no pain"; treat explicit negation as neutral.
  const negated = /\b(no|hakuna|sin|sina)\s+\w*\s?(pain|maumivu|dolor)/.test(
    text,
  );
  if (concern && !negated) {
    return {
      intent: "concern",
      sentiment: "concern",
      redFlag: false,
      matched: concern,
      alertSeverity: "high",
    };
  }
  if (text.includes("?") || /^(can|should|is|do|je|puedo|debo)\b/.test(text)) {
    return {
      intent: "question",
      sentiment: "neutral",
      redFlag: false,
      matched: null,
      alertSeverity: null,
    };
  }
  if (findMatch(text, POSITIVE)) {
    return {
      intent: "update",
      sentiment: "positive",
      redFlag: false,
      matched: null,
      alertSeverity: null,
    };
  }
  // Anything else is free-form: route to a human-reviewed draft.
  return {
    intent: "question",
    sentiment: "neutral",
    redFlag: false,
    matched: null,
    alertSeverity: null,
  };
}

export function severityLabel(severity: AlertSeverity) {
  switch (severity) {
    case "emergency":
      return "Emergency";
    case "high":
      return "Needs nurse review";
    case "medium":
      return "Callback requested";
    default:
      return "Low";
  }
}
