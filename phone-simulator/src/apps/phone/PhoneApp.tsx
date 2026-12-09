import { Clock, Delete, Grid3x3, Info, Mail, MessageCircle, Phone, PhoneIncoming, PhoneMissed, PhoneOff, PhoneOutgoing, Search, Star, UserRound } from "lucide-react";
import { useState } from "react";
import { GURA } from "@/core/identity";
import { usePhone, type CallLog } from "@/core/store";
import type { CallScript } from "@/core/types";
import { formatRelativeDay } from "@/core/util";
import { Avatar } from "../shared";

const HELPLINE: CallScript = {
  lines: [
    "Thank you for calling Gura Hospital.",
    "For emergencies, go straight to the emergency entrance: you will be treated first and asked for details later.",
    "To check your ticket, payments or medication plan, use the Gura patient portal.",
    "Please hold while we connect you to the front desk.",
  ],
};

const CONTACTS = [
  { name: GURA.name, number: GURA.phone, saved: true },
  { name: "Kevin", number: "+254 722 000 111", saved: false },
  { name: "Mum", number: "+254 733 000 222", saved: false },
];

export function PhoneApp() {
  const { state, dispatch } = usePhone();
  const tab = state.calls.tab;
  const tabs = [
    { id: "recents" as const, label: "Recents", icon: Clock },
    { id: "contacts" as const, label: "Contacts", icon: UserRound },
    { id: "keypad" as const, label: "Keypad", icon: Grid3x3 },
  ];
  return (
    <div className="flex h-full flex-col bg-white pt-[54px] text-black dark:bg-black dark:text-white">
      <div className="flex-1 overflow-hidden">{tab === "recents" ? <Recents /> : tab === "contacts" ? <Contacts /> : <Keypad />}</div>
      <nav className="flex border-t border-black/10 bg-[#f9f9f9] pb-7 pt-1.5 dark:border-white/10 dark:bg-zinc-900">
        <span className="flex flex-1 flex-col items-center text-[10px] text-[#8e8e93]"><Star className="h-6 w-6" />Favourites</span>
        {tabs.map((item) => (
          <button key={item.id} type="button" onClick={() => dispatch({ type: "PHONE_TAB", tab: item.id })} className={`flex flex-1 flex-col items-center text-[10px] ${tab === item.id ? "text-ios-blue" : "text-[#8e8e93]"}`}>
            <item.icon className="h-6 w-6" />
            {item.label}
          </button>
        ))}
      </nav>
    </div>
  );
}

function useDial() {
  const { dispatch } = usePhone();
  return (name: string, number: string) =>
    dispatch({
      type: "CALL_DIAL",
      name,
      number,
      script: number.replace(/\s/g, "") === GURA.phone.replace(/\s/g, "") ? HELPLINE : { lines: ["Calling…", "This number is not reachable in the simulator."] },
    });
}

function kindLabel(log: CallLog) {
  switch (log.kind) {
    case "missed":
      return { text: "Missed", icon: PhoneMissed };
    case "declined":
      return { text: "Declined", icon: PhoneOff };
    case "outgoing":
      return { text: "Outgoing", icon: PhoneOutgoing };
    default:
      return { text: log.durationSec ? `Incoming · ${Math.floor(log.durationSec / 60)}m ${log.durationSec % 60}s` : "Incoming", icon: PhoneIncoming };
  }
}

function Recents() {
  const { state } = usePhone();
  const dial = useDial();
  const [filter, setFilter] = useState<"all" | "missed">("all");
  const logs = state.calls.recents.filter((log) => filter === "all" || log.kind === "missed");
  return (
    <div className="flex h-full flex-col">
      <div className="flex justify-center py-1">
        <div className="flex rounded-lg bg-[#7676801f] p-0.5 text-[13px]">
          {(["all", "missed"] as const).map((value) => (
            <button key={value} type="button" onClick={() => setFilter(value)} className={`rounded-md px-6 py-1 capitalize ${filter === value ? "bg-white font-semibold shadow dark:bg-zinc-700" : ""}`}>{value}</button>
          ))}
        </div>
      </div>
      <h1 className="px-4 text-[34px] font-bold">Recents</h1>
      <div className="no-scrollbar flex-1 overflow-y-auto">
        {logs.length === 0 ? <p className="mt-10 text-center text-sm text-[#8e8e93]">No calls</p> : null}
        {logs.map((log) => {
          const label = kindLabel(log);
          return (
            <div key={log.id + log.at} className="flex items-center gap-3 pl-4">
              <label.icon className={`h-4 w-4 shrink-0 ${log.kind === "missed" || log.kind === "declined" ? "text-[#ff3b30]" : "text-[#8e8e93]"}`} />
              <button type="button" onClick={() => dial(log.name, log.number)} className="min-w-0 flex-1 border-b border-black/10 py-2.5 text-left dark:border-white/15">
                <p className={`truncate text-[17px] font-semibold ${log.kind === "missed" ? "text-[#ff3b30]" : ""}`}>{log.name}</p>
                <p className="text-[14px] text-[#8e8e93]">{label.text}</p>
              </button>
              <span className="flex items-center gap-2 border-b border-black/10 py-[19px] pr-4 text-[14px] text-[#8e8e93] dark:border-white/15">
                {formatRelativeDay(log.at)} <Info className="h-5 w-5 text-ios-blue" />
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Contacts() {
  const dial = useDial();
  const { dispatch } = usePhone();
  const [selected, setSelected] = useState<string | null>(null);
  const contact = CONTACTS.find((entry) => entry.name === selected);

  if (contact) {
    const isGura = contact.name === GURA.name;
    return (
      <div className="no-scrollbar h-full overflow-y-auto bg-[#f2f2f7] dark:bg-black">
        <button type="button" onClick={() => setSelected(null)} className="px-3 py-2 text-[17px] text-ios-blue">‹ Contacts</button>
        <div className="flex flex-col items-center pb-4">
          <Avatar name={contact.name} {...(isGura ? { src: GURA.logo } : {})} size={96} className="ring-1 ring-black/10" />
          <p className="mt-2 text-[28px] font-medium">{contact.name}</p>
          {isGura ? <p className="text-[13px] text-[#8e8e93]">Saved by Gura Hospital at registration</p> : null}
        </div>
        <div className="mx-4 grid grid-cols-4 gap-2">
          {[
            { label: "message", icon: MessageCircle, onClick: () => dispatch({ type: "OPEN_APP", app: "messages", ...(isGura ? { item: GURA.smsThreadId } : {}) }) },
            { label: "call", icon: Phone, onClick: () => dial(contact.name, contact.number) },
            { label: "WhatsApp", icon: MessageCircle, onClick: () => dispatch({ type: "OPEN_APP", app: "whatsapp", ...(isGura ? { item: GURA.whatsappChatId } : {}) }) },
            { label: "mail", icon: Mail, onClick: () => dispatch({ type: "OPEN_APP", app: "gmail" }) },
          ].map((action) => (
            <button key={action.label} type="button" onClick={action.onClick} className="flex flex-col items-center gap-1 rounded-xl bg-white py-2 text-[11px] text-ios-blue dark:bg-zinc-900">
              <action.icon className="h-5 w-5" />
              {action.label}
            </button>
          ))}
        </div>
        <div className="mx-4 mt-4 divide-y divide-black/10 rounded-xl bg-white text-[15px] dark:divide-white/10 dark:bg-zinc-900">
          <Row label="mobile" value={contact.number} />
          {isGura ? (
            <>
              <Row label="WhatsApp" value={GURA.whatsapp} />
              <Row label="SMS sender ID" value={GURA.smsSender} />
              <Row label="email" value={GURA.email} />
              <Row label="portal" value={GURA.portalHost} />
            </>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <h1 className="px-4 text-[34px] font-bold">Contacts</h1>
      <div className="mx-4 my-2 flex items-center gap-2 rounded-xl bg-[#7676801f] px-2 py-1.5 text-[#8e8e93]"><Search className="h-4 w-4" />Search</div>
      <div className="no-scrollbar flex-1 overflow-y-auto">
        {CONTACTS.map((entry) => (
          <button key={entry.name} type="button" onClick={() => setSelected(entry.name)} className="flex w-full items-center gap-3 px-4 py-2 text-left">
            <Avatar name={entry.name} {...(entry.name === GURA.name ? { src: GURA.logo } : {})} size={40} className="ring-1 ring-black/10" />
            <span className="flex-1 border-b border-black/10 py-2 text-[17px] dark:border-white/15">
              {entry.name}
              {entry.saved ? <span className="ml-2 rounded bg-gura/10 px-1.5 py-0.5 text-[11px] text-gura dark:text-gold">Hospital</span> : null}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-4 py-2">
      <p className="text-[13px]">{label}</p>
      <p className="text-ios-blue">{value}</p>
    </div>
  );
}

function Keypad() {
  const dial = useDial();
  const [number, setNumber] = useState("");
  const keys: [string, string][] = [["1", ""], ["2", "ABC"], ["3", "DEF"], ["4", "GHI"], ["5", "JKL"], ["6", "MNO"], ["7", "PQRS"], ["8", "TUV"], ["9", "WXYZ"], ["*", ""], ["0", "+"], ["#", ""]];
  const match = CONTACTS.find((contact) => contact.number.replace(/\s/g, "") === number.replace(/\s/g, ""));
  return (
    <div className="flex h-full flex-col items-center justify-end pb-6">
      <p className="min-h-[44px] text-[34px] tabular-nums">{number}</p>
      <p className="min-h-[20px] text-[14px] text-ios-blue">{match?.name ?? ""}</p>
      <div className="mt-4 grid grid-cols-3 gap-x-6 gap-y-3">
        {keys.map(([digit, letters]) => (
          <button key={digit} type="button" onClick={() => setNumber((value) => value + digit)} className="flex h-[76px] w-[76px] flex-col items-center justify-center rounded-full bg-[#e5e5ea] active:bg-[#b4b4b8] dark:bg-zinc-800">
            <span className="text-[32px] leading-none">{digit}</span>
            <span className="text-[10px] font-semibold tracking-widest">{letters}</span>
          </button>
        ))}
      </div>
      <div className="mt-4 flex w-full items-center justify-center gap-10">
        <span className="w-8" />
        <button type="button" disabled={!number} onClick={() => dial(match?.name ?? number, number)} aria-label="Call" className="flex h-[76px] w-[76px] items-center justify-center rounded-full bg-[#34c759] text-white disabled:opacity-50">
          <Phone className="h-8 w-8 fill-white" />
        </button>
        <button type="button" onClick={() => setNumber((value) => value.slice(0, -1))} aria-label="Delete" className="w-8 text-[#8e8e93]"><Delete className="h-7 w-7" /></button>
      </div>
    </div>
  );
}
