/** Parse backend timestamps; naive ISO strings (no zone) are treated as UTC. */
export function parseTs(s: string | null | undefined): Date | null {
  if (!s) return null;
  const hasZone = /[zZ]|[+-]\d\d:?\d\d$/.test(s);
  const d = new Date(hasZone ? s : `${s}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function timeLabel(s: string | null | undefined): string {
  const d = parseTs(s);
  if (!d) return "";
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const t = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return sameDay ? t : `${d.toLocaleDateString([], { day: "numeric", month: "short" })} ${t}`;
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function initials(name: string): string {
  return name
    .replace(/^Dr\.?\s+/i, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

/** Human labels for emergency categories from app/ai_layer/rules.py detect_emergency. */
export const SAFETY_FLAG_LABELS: Record<string, string> = {
  breathing: "breathing",
  chest_pain: "chest pain",
  unconscious: "unconscious",
  seizure: "seizure",
  bleeding: "bleeding",
  stroke: "stroke signs",
  self_harm: "self-harm",
  poison_overdose: "poison / overdose",
  airway_allergy: "airway / allergy",
  infant_danger: "infant danger signs",
  pregnancy_danger: "pregnancy danger signs",
};

export function safetyFlagLabel(code: string): string {
  return SAFETY_FLAG_LABELS[code] ?? code.replace(/^emergency_/, "").replace(/_/g, " ");
}

/** Split a line on **bold** markers into segments for rendering. Unclosed markers stay literal. */
export function splitBold(line: string): { text: string; bold: boolean }[] {
  const out: { text: string; bold: boolean }[] = [];
  const re = /\*\*(.+?)\*\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    if (m.index > last) out.push({ text: line.slice(last, m.index), bold: false });
    out.push({ text: m[1], bold: true });
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push({ text: line.slice(last), bold: false });
  return out;
}
