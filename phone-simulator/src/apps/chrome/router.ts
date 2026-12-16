import { GURA } from "@/core/identity";

/** Mini "internal web": URLs inside the phone map to React pages. */

export type PageKey =
  | "newtab"
  | "home"
  | "enroll"
  | "ticket"
  | "reschedule"
  | "pay"
  | "results"
  | "plan"
  | "doc"
  | "rate"
  | "balance"
  | "visit-pay"
  | "notfound";

export interface ParsedUrl {
  href: string;
  host: string;
  path: string;
  search: URLSearchParams;
  secure: boolean;
  page: PageKey;
  param: string | null;
}

const ROUTES: { pattern: RegExp; page: PageKey }[] = [
  { pattern: /^\/?$/, page: "home" },
  { pattern: /^\/enroll\/?$/, page: "enroll" },
  { pattern: /^\/pay-visit\/?$/, page: "visit-pay" },
  { pattern: /^\/ticket\/([\w-]+)\/?$/, page: "ticket" },
  { pattern: /^\/reschedule\/([\w-]+)\/?$/, page: "reschedule" },
  { pattern: /^\/pay\/([\w-]+)\/?$/, page: "pay" },
  { pattern: /^\/results\/([\w-]+)\/?$/, page: "results" },
  { pattern: /^\/plan\/([\w-]+)\/?$/, page: "plan" },
  { pattern: /^\/doc\/([\w.-]+)\/?$/, page: "doc" },
  { pattern: /^\/rate\/([\w-]+)\/?$/, page: "rate" },
  { pattern: /^\/balance\/?$/, page: "balance" },
];

function internalHosts(): string[] {
  const main = (import.meta.env["VITE_MAIN_APP_URL"] as string | undefined) ?? "http://localhost:3001";
  const hosts: string[] = [GURA.portalHost, "localhost:3001", "127.0.0.1:3001"];
  try {
    hosts.push(new URL(main).host);
  } catch {
    /* ignore malformed config */
  }
  return hosts;
}

/** Turn whatever the user typed into a URL string. */
export function normaliseInput(input: string): string {
  const value = input.trim();
  if (!value) return "chrome://newtab";
  if (/^(https?|chrome):\/\//i.test(value)) return value;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/.test(value) || /^localhost(:\d+)?(\/.*)?$/.test(value)) return `https://${value}`;
  return `https://www.google.com/search?q=${encodeURIComponent(value)}`;
}

export function parseUrl(href: string): ParsedUrl {
  if (href === "chrome://newtab") {
    return { href, host: "", path: "", search: new URLSearchParams(), secure: true, page: "newtab", param: null };
  }
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return { href, host: href, path: "", search: new URLSearchParams(), secure: false, page: "notfound", param: null };
  }
  const base = { href, host: url.host, path: url.pathname, search: url.searchParams, secure: url.protocol === "https:" };
  if (!internalHosts().includes(url.host)) return { ...base, page: "notfound", param: null };
  // On the real hospital app host only /enroll is mirrored inside the phone.
  const onPortal = url.host === GURA.portalHost;
  for (const route of ROUTES) {
    const match = route.pattern.exec(url.pathname);
    if (match && (onPortal || route.page === "enroll" || route.page === "visit-pay")) return { ...base, page: route.page, param: match[1] ?? null };
  }
  return { ...base, page: "notfound", param: null };
}

const TITLES: Record<PageKey, string> = {
  newtab: "New tab",
  home: "Gura patient portal",
  enroll: "Activate your patient portal",
  "visit-pay": "Pay for a visit",
  ticket: "Your visit ticket",
  reschedule: "Reschedule your visit",
  pay: "Secure payment",
  results: "Your lab results",
  plan: "Your medication plan",
  doc: "Document",
  rate: "Rate your visit",
  balance: "Your balance",
  notfound: "Page not found",
};

/** Title/description used for link previews in Messages and WhatsApp. */
export function describeUrl(href: string): { title: string; description: string; host: string } | null {
  const parsed = parseUrl(href);
  if (parsed.page === "notfound" || parsed.page === "newtab") return null;
  const descriptions: Partial<Record<PageKey, string>> = {
    enroll: "Enter your phone number, ID and one-time code.",
    "visit-pay": "Registered patients pay here for an open visit ticket.",
    ticket: `Ticket ${parsed.param ?? ""} · status, time and directions`,
    reschedule: "Pick a new time for your visit.",
    pay: `Pay ${parsed.param ?? ""} with M-Pesa. No cash at Gura.`,
    results: "Reviewed by your doctor, with a plain-language note.",
    plan: "Medicines, doses and how to take them.",
    rate: "Tell us how your visit went (1 minute).",
    balance: "Credit and amounts owed.",
    home: "Your ticket, payments and medication plan.",
  };
  return { title: TITLES[parsed.page], description: descriptions[parsed.page] ?? "Gura Hospital", host: parsed.host };
}

export function pageTitle(page: PageKey) {
  return TITLES[page];
}
