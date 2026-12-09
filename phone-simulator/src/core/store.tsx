import { createContext, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { ScenarioEngine, describeEvent, type EngineSnapshot, type LogEntry } from "./engine";
import { GURA } from "./identity";
import { createTransport, type MessageTransport } from "./transport";
import type { AppId, CallScript, ClientReply, EmailAttachment, EmailBody, ReplyChannel, SimEvent, WaContent } from "./types";
import { uid } from "./util";

/* --------------------------------- state --------------------------------- */

export interface SmsMessage { id: string; dir: "in" | "out"; body: string; at: number; status?: "sending" | "delivered" }
export interface SmsThread { id: string; name: string; number: string; messages: SmsMessage[]; unread: number; typing: boolean }
export interface WaMessage { id: string; dir: "in" | "out"; content: WaContent; at: number; status?: "sent" | "delivered" | "read" }
export interface WaChat { id: string; name: string; verified: boolean; business: boolean; about: string; messages: WaMessage[]; unread: number; typing: boolean; lastSeenAt: number }
export interface Email {
  id: string;
  folder: "inbox" | "sent";
  category: "primary" | "updates";
  from: { name: string; address: string };
  to: string;
  subject: string;
  preheader: string;
  body: EmailBody;
  attachments: EmailAttachment[];
  at: number;
  unread: boolean;
  starred: boolean;
}
export interface CallLog { id: string; name: string; number: string; at: number; kind: "missed" | "received" | "declined" | "outgoing"; durationSec: number }
export interface ActiveCall { id: string; name: string; number: string; script: CallScript; state: "ringing" | "active"; direction: "in" | "out"; startedAt: number | null }
export interface PhoneNotification { id: string; app: AppId; title: string; body: string; at: number; target: { app: AppId; item?: string } }
export interface ChromeTab { id: string; history: string[]; index: number }
export interface Draft { to: string; subject: string; body: string; replyTo?: string }

export interface PhoneState {
  theme: "light" | "dark";
  locked: boolean;
  owner: { fullName: string; phone: string; email: string | null } | null;
  currentApp: AppId | null;
  recents: AppId[];
  showRecents: boolean;
  notifications: PhoneNotification[];
  banner: PhoneNotification | null;
  sms: { threads: Record<string, SmsThread>; order: string[]; open: string | null };
  wa: { chats: Record<string, WaChat>; order: string[]; open: string | null };
  mail: { emails: Email[]; open: string | null; tab: "primary" | "updates"; draft: Draft | null };
  calls: { active: ActiveCall | null; recents: CallLog[]; tab: "recents" | "contacts" | "keypad" };
  chrome: { tabs: ChromeTab[]; active: string; showTabs: boolean; navNonce: number };
}

const HOUR = 3_600_000;

function initialState(embedded: boolean): PhoneState {
  const now = Date.now();
  const firstTab = { id: uid("tab"), history: ["chrome://newtab"], index: 0 };
  return {
    theme: "light",
    locked: !embedded,
    owner: null,
    currentApp: null,
    recents: [],
    showRecents: false,
    notifications: [],
    banner: null,
    sms: {
      threads: {
        kevin: { id: "kevin", name: "Kevin", number: "+254 722 000 111", unread: 0, typing: false, messages: [{ id: uid("m"), dir: "in", body: "Niko njiani, nitafika saa nane 👍", at: now - 26 * HOUR }] },
      },
      order: ["kevin"],
      open: null,
    },
    wa: {
      chats: {
        mum: {
          id: "mum", name: "Mum", verified: false, business: false, about: "Available", unread: 0, typing: false, lastSeenAt: now - 2 * HOUR,
          messages: [{ id: uid("w"), dir: "in", content: { kind: "text", text: "Umefika salama? Call me later ❤️" }, at: now - 20 * HOUR }],
        },
      },
      order: ["mum"],
      open: null,
    },
    mail: {
      emails: [
        {
          id: uid("mail"), folder: "inbox", category: "primary", from: { name: "Kenya Power", address: "alerts@example.co.ke" }, to: "me",
          subject: "Your token purchase", preheader: "Thank you for your purchase of KES 500 tokens.", at: now - 30 * HOUR, unread: false, starred: false,
          body: { kind: "branded", heading: "Token purchase", paragraphs: ["Thank you for your purchase of KES 500 tokens."] }, attachments: [],
        },
      ],
      open: null,
      tab: "primary",
      draft: null,
    },
    calls: {
      active: null,
      recents: [{ id: uid("c"), name: "Kevin", number: "+254 722 000 111", at: now - 28 * HOUR, kind: "received", durationSec: 74 }],
      tab: "recents",
    },
    chrome: { tabs: [firstTab], active: firstTab.id, showTabs: false, navNonce: 0 },
  };
}

/* -------------------------------- actions -------------------------------- */

export type Action =
  | { type: "DELIVER"; event: SimEvent }
  | { type: "DISMISS_BANNER" }
  | { type: "LOCK" }
  | { type: "UNLOCK" }
  | { type: "SET_THEME"; theme: PhoneState["theme"] }
  | { type: "SET_OWNER"; owner: PhoneState["owner"] }
  | { type: "OPEN_APP"; app: AppId; item?: string }
  | { type: "OPEN_NOTIFICATION"; id: string }
  | { type: "CLEAR_NOTIFICATIONS" }
  | { type: "GO_HOME" }
  | { type: "BACK" }
  | { type: "TOGGLE_RECENTS"; show?: boolean }
  | { type: "SMS_OPEN"; id: string | null }
  | { type: "SMS_SEND"; threadId: string; id: string; body: string }
  | { type: "SMS_STATUS"; threadId: string; id: string; status: SmsMessage["status"] }
  | { type: "WA_OPEN"; id: string | null }
  | { type: "WA_SEND"; chatId: string; id: string; text: string }
  | { type: "WA_STATUS"; chatId: string; id: string; status: WaMessage["status"] }
  | { type: "MAIL_OPEN"; id: string | null }
  | { type: "MAIL_TAB"; tab: PhoneState["mail"]["tab"] }
  | { type: "MAIL_STAR"; id: string }
  | { type: "MAIL_DRAFT"; draft: Draft | null }
  | { type: "MAIL_SEND"; draft: Draft; id: string }
  | { type: "PHONE_TAB"; tab: PhoneState["calls"]["tab"] }
  | { type: "CALL_DIAL"; name: string; number: string; script: CallScript }
  | { type: "CALL_ACCEPT" }
  | { type: "CALL_DECLINE" }
  | { type: "CALL_MISSED"; id: string }
  | { type: "CALL_END" }
  | { type: "CHROME_OPEN"; url: string; newTab?: boolean }
  | { type: "CHROME_BACK" }
  | { type: "CHROME_FORWARD" }
  | { type: "CHROME_RELOAD" }
  | { type: "CHROME_NEW_TAB" }
  | { type: "CHROME_SWITCH_TAB"; id: string }
  | { type: "CHROME_CLOSE_TAB"; id: string }
  | { type: "CHROME_SHOW_TABS"; show: boolean }
  | { type: "RESET"; embedded: boolean };

function isViewing(state: PhoneState, app: AppId, item?: string) {
  if (state.locked || state.currentApp !== app) return false;
  if (!item) return true;
  if (app === "messages") return state.sms.open === item;
  if (app === "whatsapp") return state.wa.open === item;
  if (app === "gmail") return state.mail.open === item;
  return true;
}

function notify(state: PhoneState, notification: PhoneNotification): PhoneState {
  if (isViewing(state, notification.target.app, notification.target.item)) return state;
  return {
    ...state,
    notifications: [notification, ...state.notifications].slice(0, 30),
    banner: state.locked ? state.banner : notification,
  };
}

function pushRecent(recents: AppId[], app: AppId) {
  return [app, ...recents.filter((entry) => entry !== app)].slice(0, 5);
}

function ensureGuraSms(state: PhoneState): PhoneState["sms"] {
  if (state.sms.threads[GURA.smsThreadId]) return state.sms;
  return {
    ...state.sms,
    threads: { ...state.sms.threads, [GURA.smsThreadId]: { id: GURA.smsThreadId, name: GURA.smsSender, number: GURA.smsSender, messages: [], unread: 0, typing: false } },
    order: [GURA.smsThreadId, ...state.sms.order],
  };
}

function ensureGuraWa(state: PhoneState): PhoneState["wa"] {
  if (state.wa.chats[GURA.whatsappChatId]) return state.wa;
  return {
    ...state.wa,
    chats: {
      ...state.wa.chats,
      [GURA.whatsappChatId]: { id: GURA.whatsappChatId, name: GURA.name, verified: true, business: true, about: "Official account · Nairobi, Kenya", messages: [], unread: 0, typing: false, lastSeenAt: Date.now() },
    },
    order: [GURA.whatsappChatId, ...state.wa.order],
  };
}

function bumpOrder(order: string[], id: string) {
  return [id, ...order.filter((entry) => entry !== id)];
}

function clearNotificationsFor(state: PhoneState, app: AppId, item?: string | null): PhoneNotification[] {
  return state.notifications.filter((n) => !(n.target.app === app && (!item || !n.target.item || n.target.item === item)));
}

function openItem(state: PhoneState, app: AppId, item?: string): PhoneState {
  let next: PhoneState = { ...state, currentApp: app, recents: pushRecent(state.recents, app), showRecents: false };
  if (app === "messages") {
    const id = item && next.sms.threads[item] ? item : null;
    next = { ...next, sms: { ...next.sms, open: id, threads: id ? { ...next.sms.threads, [id]: { ...next.sms.threads[id]!, unread: 0 } } : next.sms.threads } };
  } else if (app === "whatsapp") {
    const id = item && next.wa.chats[item] ? item : null;
    next = { ...next, wa: { ...next.wa, open: id, chats: id ? { ...next.wa.chats, [id]: { ...next.wa.chats[id]!, unread: 0 } } : next.wa.chats } };
  } else if (app === "gmail") {
    const id = item && next.mail.emails.some((mail) => mail.id === item) ? item : null;
    next = { ...next, mail: { ...next.mail, open: id, draft: null, emails: id ? next.mail.emails.map((mail) => (mail.id === id ? { ...mail, unread: false } : mail)) : next.mail.emails } };
  } else if (app === "chrome" && item) {
    next = chromeOpen(next, item, false);
  } else if (app === "phone" && item) {
    next = { ...next, calls: { ...next.calls, tab: "recents" } };
  }
  return { ...next, notifications: clearNotificationsFor(next, app, item) };
}

function activeTab(state: PhoneState) {
  return state.chrome.tabs.find((tab) => tab.id === state.chrome.active) ?? state.chrome.tabs[0]!;
}

function chromeOpen(state: PhoneState, url: string, newTab: boolean): PhoneState {
  if (newTab) {
    const tab = { id: uid("tab"), history: [url], index: 0 };
    return { ...state, chrome: { ...state.chrome, tabs: [...state.chrome.tabs, tab], active: tab.id, showTabs: false, navNonce: state.chrome.navNonce + 1 } };
  }
  const tab = activeTab(state);
  const history = [...tab.history.slice(0, tab.index + 1), url];
  const updated = { ...tab, history, index: history.length - 1 };
  return { ...state, chrome: { ...state.chrome, tabs: state.chrome.tabs.map((t) => (t.id === tab.id ? updated : t)), showTabs: false, navNonce: state.chrome.navNonce + 1 } };
}

function chromeMove(state: PhoneState, delta: number): PhoneState {
  const tab = activeTab(state);
  const index = tab.index + delta;
  if (index < 0 || index >= tab.history.length) return state;
  return { ...state, chrome: { ...state.chrome, tabs: state.chrome.tabs.map((t) => (t.id === tab.id ? { ...t, index } : t)), navNonce: state.chrome.navNonce + 1 } };
}

function endCall(state: PhoneState, kind: CallLog["kind"]): PhoneState {
  const call = state.calls.active;
  if (!call) return state;
  const durationSec = call.startedAt ? Math.round((Date.now() - call.startedAt) / 1000) : 0;
  const log: CallLog = { id: call.id, name: call.name, number: call.number, at: Date.now(), kind, durationSec };
  return { ...state, calls: { ...state.calls, active: null, recents: [log, ...state.calls.recents] } };
}

export function reducer(state: PhoneState, action: Action): PhoneState {
  switch (action.type) {
    case "DELIVER": {
      const event = action.event;
      switch (event.type) {
        case "typing": {
          if (event.channel === "sms") {
            const sms = ensureGuraSms(state);
            const thread = sms.threads[event.threadId];
            if (!thread) return state;
            return { ...state, sms: { ...sms, threads: { ...sms.threads, [thread.id]: { ...thread, typing: true } } } };
          }
          const wa = ensureGuraWa(state);
          const chat = wa.chats[event.threadId];
          if (!chat) return state;
          return { ...state, wa: { ...wa, chats: { ...wa.chats, [chat.id]: { ...chat, typing: true } } } };
        }
        case "sms": {
          const sms = ensureGuraSms(state);
          const base = sms.threads[event.threadId] ?? { id: event.threadId, name: event.threadId, number: event.threadId, messages: [], unread: 0, typing: false };
          const viewing = isViewing(state, "messages", base.id);
          const thread: SmsThread = { ...base, typing: false, unread: viewing ? 0 : base.unread + 1, messages: [...base.messages, { id: event.id, dir: "in", body: event.body, at: event.at }] };
          const next = { ...state, sms: { ...sms, threads: { ...sms.threads, [thread.id]: thread }, order: bumpOrder(sms.order, thread.id) } };
          return notify(next, { id: event.id, app: "messages", title: thread.name, body: event.body, at: event.at, target: { app: "messages", item: thread.id } });
        }
        case "whatsapp": {
          const wa = ensureGuraWa(state);
          const base = wa.chats[event.chatId];
          if (!base) return state;
          const viewing = isViewing(state, "whatsapp", base.id);
          const chat: WaChat = { ...base, typing: false, lastSeenAt: event.at, unread: viewing ? 0 : base.unread + 1, messages: [...base.messages, { id: event.id, dir: "in", content: event.content, at: event.at }] };
          const next = { ...state, wa: { ...wa, chats: { ...wa.chats, [chat.id]: chat }, order: bumpOrder(wa.order, chat.id) } };
          const preview = event.content.kind === "text" ? event.content.text : event.content.kind === "image" ? `📷 ${event.content.caption ?? "Photo"}` : `📄 ${event.content.title}`;
          return notify(next, { id: event.id, app: "whatsapp", title: chat.name, body: preview, at: event.at, target: { app: "whatsapp", item: chat.id } });
        }
        case "email": {
          const mail: Email = {
            id: event.id, folder: "inbox", category: event.email.category, from: event.email.from, to: "me", subject: event.email.subject,
            preheader: event.email.preheader, body: event.email.body, attachments: event.email.attachments ?? [], at: event.at, unread: true, starred: false,
          };
          const next = { ...state, mail: { ...state.mail, emails: [mail, ...state.mail.emails] } };
          return notify(next, { id: event.id, app: "gmail", title: `${event.email.from.name} · ${event.email.subject}`, body: event.email.preheader, at: event.at, target: { app: "gmail", item: mail.id } });
        }
        case "call": {
          if (state.calls.active) {
            const missed: CallLog = { id: event.id, name: event.caller.name, number: event.caller.number, at: event.at, kind: "missed", durationSec: 0 };
            return notify({ ...state, calls: { ...state.calls, recents: [missed, ...state.calls.recents] } }, { id: event.id, app: "phone", title: "Missed call", body: event.caller.name, at: event.at, target: { app: "phone", item: event.id } });
          }
          return { ...state, calls: { ...state.calls, active: { id: event.id, name: event.caller.name, number: event.caller.number, script: event.script, state: "ringing", direction: "in", startedAt: null } } };
        }
      }
      return state;
    }
    case "DISMISS_BANNER":
      return { ...state, banner: null };
    case "LOCK":
      return { ...state, locked: true, banner: null, showRecents: false };
    case "UNLOCK":
      return { ...state, locked: false };
    case "SET_THEME":
      return { ...state, theme: action.theme };
    case "SET_OWNER":
      return { ...state, owner: action.owner };
    case "OPEN_APP":
      return openItem({ ...state, locked: false, banner: null }, action.app, action.item);
    case "OPEN_NOTIFICATION": {
      const notification = state.notifications.find((n) => n.id === action.id) ?? (state.banner?.id === action.id ? state.banner : null);
      if (!notification) return state;
      return openItem({ ...state, locked: false, banner: null }, notification.target.app, notification.target.item);
    }
    case "CLEAR_NOTIFICATIONS":
      return { ...state, notifications: [] };
    case "GO_HOME":
      return { ...state, currentApp: null, showRecents: false };
    case "TOGGLE_RECENTS":
      return { ...state, showRecents: action.show ?? !state.showRecents };
    case "BACK": {
      if (state.showRecents) return { ...state, showRecents: false };
      switch (state.currentApp) {
        case "messages":
          return state.sms.open ? { ...state, sms: { ...state.sms, open: null } } : { ...state, currentApp: null };
        case "whatsapp":
          return state.wa.open ? { ...state, wa: { ...state.wa, open: null } } : { ...state, currentApp: null };
        case "gmail":
          if (state.mail.draft) return { ...state, mail: { ...state.mail, draft: null } };
          return state.mail.open ? { ...state, mail: { ...state.mail, open: null } } : { ...state, currentApp: null };
        case "chrome": {
          if (state.chrome.showTabs) return { ...state, chrome: { ...state.chrome, showTabs: false } };
          const tab = activeTab(state);
          return tab.index > 0 ? chromeMove(state, -1) : { ...state, currentApp: null };
        }
        default:
          return { ...state, currentApp: null };
      }
    }
    case "SMS_OPEN":
      return action.id ? openItem(state, "messages", action.id) : { ...state, sms: { ...state.sms, open: null } };
    case "SMS_SEND": {
      const thread = state.sms.threads[action.threadId];
      if (!thread) return state;
      const message: SmsMessage = { id: action.id, dir: "out", body: action.body, at: Date.now(), status: "sending" };
      return { ...state, sms: { ...state.sms, order: bumpOrder(state.sms.order, thread.id), threads: { ...state.sms.threads, [thread.id]: { ...thread, messages: [...thread.messages, message] } } } };
    }
    case "SMS_STATUS": {
      const thread = state.sms.threads[action.threadId];
      if (!thread) return state;
      return { ...state, sms: { ...state.sms, threads: { ...state.sms.threads, [thread.id]: { ...thread, messages: thread.messages.map((m) => (m.id === action.id ? { ...m, status: action.status } : m)) } } } };
    }
    case "WA_OPEN":
      return action.id ? openItem(state, "whatsapp", action.id) : { ...state, wa: { ...state.wa, open: null } };
    case "WA_SEND": {
      const chat = state.wa.chats[action.chatId];
      if (!chat) return state;
      const message: WaMessage = { id: action.id, dir: "out", content: { kind: "text", text: action.text }, at: Date.now(), status: "sent" };
      return { ...state, wa: { ...state.wa, order: bumpOrder(state.wa.order, chat.id), chats: { ...state.wa.chats, [chat.id]: { ...chat, messages: [...chat.messages, message] } } } };
    }
    case "WA_STATUS": {
      const chat = state.wa.chats[action.chatId];
      if (!chat) return state;
      return { ...state, wa: { ...state.wa, chats: { ...state.wa.chats, [chat.id]: { ...chat, messages: chat.messages.map((m) => (m.id === action.id ? { ...m, status: action.status } : m)) } } } };
    }
    case "MAIL_OPEN":
      return action.id ? openItem(state, "gmail", action.id) : { ...state, mail: { ...state.mail, open: null } };
    case "MAIL_TAB":
      return { ...state, mail: { ...state.mail, tab: action.tab } };
    case "MAIL_STAR":
      return { ...state, mail: { ...state.mail, emails: state.mail.emails.map((m) => (m.id === action.id ? { ...m, starred: !m.starred } : m)) } };
    case "MAIL_DRAFT":
      return { ...state, mail: { ...state.mail, draft: action.draft } };
    case "MAIL_SEND": {
      const sent: Email = {
        id: action.id, folder: "sent", category: "primary", from: { name: "Me", address: state.owner?.email ?? "me" }, to: action.draft.to,
        subject: action.draft.subject, preheader: action.draft.body.slice(0, 80), body: { kind: "branded", heading: action.draft.subject, paragraphs: [action.draft.body] },
        attachments: [], at: Date.now(), unread: false, starred: false,
      };
      return { ...state, mail: { ...state.mail, draft: null, emails: [sent, ...state.mail.emails] } };
    }
    case "PHONE_TAB":
      return { ...state, calls: { ...state.calls, tab: action.tab } };
    case "CALL_DIAL":
      if (state.calls.active) return state;
      return { ...state, calls: { ...state.calls, active: { id: uid("call"), name: action.name, number: action.number, script: action.script, state: "active", direction: "out", startedAt: Date.now() } } };
    case "CALL_ACCEPT":
      if (!state.calls.active) return state;
      return { ...state, locked: state.locked, calls: { ...state.calls, active: { ...state.calls.active, state: "active", startedAt: Date.now() } } };
    case "CALL_DECLINE":
      return endCall(state, "declined");
    case "CALL_MISSED": {
      const call = state.calls.active;
      if (!call || call.id !== action.id || call.state !== "ringing") return state;
      return notify(endCall(state, "missed"), { id: uid("n"), app: "phone", title: "Missed call", body: call.name, at: Date.now(), target: { app: "phone", item: call.id } });
    }
    case "CALL_END":
      return endCall(state, state.calls.active?.direction === "out" ? "outgoing" : "received");
    case "CHROME_OPEN":
      return chromeOpen({ ...state, currentApp: "chrome", recents: pushRecent(state.recents, "chrome"), locked: false }, action.url, action.newTab ?? false);
    case "CHROME_BACK":
      return chromeMove(state, -1);
    case "CHROME_FORWARD":
      return chromeMove(state, 1);
    case "CHROME_RELOAD":
      return { ...state, chrome: { ...state.chrome, navNonce: state.chrome.navNonce + 1 } };
    case "CHROME_NEW_TAB":
      return chromeOpen(state, "chrome://newtab", true);
    case "CHROME_SWITCH_TAB":
      return { ...state, chrome: { ...state.chrome, active: action.id, showTabs: false, navNonce: state.chrome.navNonce + 1 } };
    case "CHROME_CLOSE_TAB": {
      const tabs = state.chrome.tabs.filter((tab) => tab.id !== action.id);
      if (tabs.length === 0) {
        const fresh = { id: uid("tab"), history: ["chrome://newtab"], index: 0 };
        return { ...state, chrome: { ...state.chrome, tabs: [fresh], active: fresh.id } };
      }
      return { ...state, chrome: { ...state.chrome, tabs, active: state.chrome.active === action.id ? tabs[tabs.length - 1]!.id : state.chrome.active } };
    }
    case "CHROME_SHOW_TABS":
      return { ...state, chrome: { ...state.chrome, showTabs: action.show } };
    case "RESET":
      return { ...initialState(action.embedded), theme: state.theme, owner: state.owner };
  }
}

/* -------------------------------- runtime -------------------------------- */

interface PhoneRuntime {
  state: PhoneState;
  dispatch: React.Dispatch<Action>;
  engine: ScenarioEngine;
  engineState: EngineSnapshot;
  transportName: string;
  log: LogEntry[];
  clearLog: () => void;
  embedded: boolean;
  /** Patient action on the phone that the hospital system should know about. */
  reply: (channel: ReplyChannel, threadId: string, text: string) => void;
  sendSms: (threadId: string, body: string) => void;
  sendWhatsApp: (chatId: string, text: string) => void;
  sendEmail: (draft: Draft) => void;
  openUrl: (url: string, newTab?: boolean) => void;
}

const RuntimeContext = createContext<PhoneRuntime | null>(null);

const engineSingleton = new ScenarioEngine();

export function PhoneProvider({ children, embedded, getToken }: { children: ReactNode; embedded: boolean; getToken: () => Promise<string | null> }) {
  const [state, dispatch] = useReducer(reducer, embedded, initialState);
  const [engineState, setEngineState] = useState(engineSingleton.getSnapshot());
  const [log, setLog] = useState<LogEntry[]>([]);
  const transportRef = useRef<MessageTransport | null>(null);
  const tokenRef = useRef(getToken);
  tokenRef.current = getToken;
  const [transportName, setTransportName] = useState("…");
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    const engine = engineSingleton;
    const offLog = engine.onLog((entry) => setLog((entries) => [...entries.slice(-299), entry]));
    const offState = engine.onState(setEngineState);
    const transport = createTransport({ engine, embedded, getToken: () => tokenRef.current() });
    transportRef.current = transport;
    setTransportName(transport.name);
    const offEvent = transport.onEvent((event) => {
      dispatch({ type: "DELIVER", event });
      if (event.type === "call") {
        // Unanswered calls become missed after 25 s and tell the system.
        window.setTimeout(() => {
          const active = stateRef.current.calls.active;
          if (active?.id === event.id && active.state === "ringing") {
            dispatch({ type: "CALL_MISSED", id: event.id });
            transport.sendReply({ channel: "call", threadId: event.id, text: "missed", at: Date.now() });
          }
        }, 25_000);
      }
      if (transport.name.includes("bridge") && event.id.startsWith("bridge")) {
        // Bridge events are not emitted by the engine, so log them here.
        engine.log("out", event.type, describeEvent(event));
      }
    });
    const offCommand = transport.onCommand((command) => {
      if (command.type === "open-app") dispatch({ type: "OPEN_APP", app: command.app });
      else if (command.type === "unlock") dispatch({ type: "UNLOCK" });
      else if (command.type === "set-owner") dispatch({ type: "SET_OWNER", owner: command.owner });
      else if (command.type === "open-url") dispatch({ type: "CHROME_OPEN", url: command.url });
    });
    return () => {
      offLog();
      offState();
      offEvent();
      offCommand();
      transport.dispose();
    };
  }, [embedded]);

  // Heads-up banners hide themselves.
  useEffect(() => {
    if (!state.banner) return;
    const timer = window.setTimeout(() => dispatch({ type: "DISMISS_BANNER" }), 4500);
    return () => window.clearTimeout(timer);
  }, [state.banner]);

  const runtime = useMemo<PhoneRuntime>(() => {
    const reply = (channel: ReplyChannel, threadId: string, text: string) => {
      const message: ClientReply = { channel, threadId, text, at: Date.now() };
      transportRef.current?.sendReply(message);
    };
    return {
      state,
      dispatch,
      engine: engineSingleton,
      engineState,
      transportName,
      log,
      clearLog: () => setLog([]),
      embedded,
      reply,
      sendSms: (threadId, body) => {
        const id = uid("sms");
        dispatch({ type: "SMS_SEND", threadId, id, body });
        window.setTimeout(() => dispatch({ type: "SMS_STATUS", threadId, id, status: "delivered" }), 700);
        reply("sms", threadId, body);
      },
      sendWhatsApp: (chatId, text) => {
        const id = uid("wa");
        dispatch({ type: "WA_SEND", chatId, id, text });
        window.setTimeout(() => dispatch({ type: "WA_STATUS", chatId, id, status: "delivered" }), 900);
        window.setTimeout(() => dispatch({ type: "WA_STATUS", chatId, id, status: "read" }), 2400);
        reply("whatsapp", chatId, text);
      },
      sendEmail: (draft) => {
        dispatch({ type: "MAIL_SEND", draft, id: uid("mail") });
        reply("email", draft.replyTo ?? "compose", `${draft.subject}\n${draft.body}`);
      },
      openUrl: (url, newTab) => dispatch({ type: "CHROME_OPEN", url, ...(newTab ? { newTab } : {}) }),
    };
  }, [state, engineState, transportName, log, embedded]);

  return <RuntimeContext.Provider value={runtime}>{children}</RuntimeContext.Provider>;
}

export function usePhone() {
  const runtime = useContext(RuntimeContext);
  if (!runtime) throw new Error("usePhone must be used inside PhoneProvider");
  return runtime;
}
