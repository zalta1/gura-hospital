let counter = 0;
export function uid(prefix = "id"): string {
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}_${counter.toString(36)}`;
}

export function formatClock(at: number | Date): string {
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function formatRelativeDay(at: number): string {
  const date = new Date(at);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return formatClock(at);
  return date.toLocaleDateString([], { day: "numeric", month: "short" });
}

export function formatKes(amount: number): string {
  return `KES ${amount.toLocaleString("en-KE")}`;
}

const URL_RE = /(https?:\/\/[^\s]+)/g;

/** Split text into plain and link parts for rendering tappable links. */
export function splitLinks(text: string): { text: string; url?: string }[] {
  const parts: { text: string; url?: string }[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_RE)) {
    const index = match.index ?? 0;
    const raw = match[0].replace(/[.,)]+$/, "");
    if (index > last) parts.push({ text: text.slice(last, index) });
    parts.push({ text: raw, url: raw });
    last = index + raw.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

export function firstLink(text: string): string | null {
  return splitLinks(text).find((part) => part.url)?.url ?? null;
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("");
}
