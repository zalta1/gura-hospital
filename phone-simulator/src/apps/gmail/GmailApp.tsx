import { Archive, ArrowLeft, Forward, Inbox, Loader2, Mail, Menu, MoreVertical, Paperclip, Pencil, Reply, Search, Send, Star, Tag, Trash2, X } from "lucide-react";
import { useRef, useState } from "react";
import { GURA } from "@/core/identity";
import { usePhone, type Email } from "@/core/store";
import { formatClock, formatRelativeDay } from "@/core/util";
import { Avatar } from "../shared";
import { EmailBodyView } from "./EmailBody";
import { useOwner } from "@/os/useOwner";

const avatarColors = ["#1a73e8", "#e8710a", "#188038", "#a142f4", "#d93025"];
function colorFor(name: string) {
  return avatarColors[[...name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % avatarColors.length];
}

function SenderAvatar({ email, size = 40 }: { email: Email; size?: number }) {
  if (email.from.address.endsWith("gurahospital.co.ke")) return <Avatar name={email.from.name} src={GURA.logo} size={size} className="ring-1 ring-black/10" />;
  return (
    <span style={{ width: size, height: size, background: colorFor(email.from.name) }} className="flex shrink-0 items-center justify-center rounded-full text-[17px] font-medium text-white">
      {email.from.name[0]?.toUpperCase()}
    </span>
  );
}

export function GmailApp() {
  const { state } = usePhone();
  if (state.mail.draft) return <Compose />;
  const email = state.mail.open ? state.mail.emails.find((mail) => mail.id === state.mail.open) : null;
  return email ? <EmailDetail email={email} /> : <InboxList />;
}

function InboxList() {
  const { state, dispatch } = usePhone();
  const [query, setQuery] = useState("");
  const [folder, setFolder] = useState<"inbox" | "sent">("inbox");
  const [refreshing, setRefreshing] = useState(false);
  const [pull, setPull] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const start = useRef<number | null>(null);

  const emails = state.mail.emails.filter((mail) => {
    if (mail.folder !== folder) return false;
    if (folder === "inbox" && !query && mail.category !== state.mail.tab) return false;
    if (!query) return true;
    const haystack = `${mail.from.name} ${mail.subject} ${mail.preheader}`.toLowerCase();
    return haystack.includes(query.toLowerCase());
  });
  const unreadUpdates = state.mail.emails.filter((mail) => mail.folder === "inbox" && mail.category === "updates" && mail.unread).length;

  function release() {
    if (pull > 60) {
      setRefreshing(true);
      window.setTimeout(() => setRefreshing(false), 1100);
    }
    setPull(0);
    start.current = null;
  }

  return (
    <div className="relative flex h-full flex-col bg-white pt-[54px] text-[#1f1f1f] dark:bg-[#1f1f1f] dark:text-[#e3e3e3]">
      <div className="mx-3 my-2 flex items-center gap-3 rounded-full bg-[#eef2fa] px-4 py-2.5 dark:bg-[#303030]">
        <button type="button" onClick={() => setFolder(folder === "inbox" ? "sent" : "inbox")} aria-label="Switch folder"><Menu className="h-5 w-5" /></button>
        <Search className="h-4 w-4 text-[#5f6368]" />
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search in mail" className="min-w-0 flex-1 bg-transparent text-[16px] outline-none" />
        {query ? <button type="button" onClick={() => setQuery("")} aria-label="Clear"><X className="h-4 w-4" /></button> : <OwnerAvatar />}
      </div>
      {folder === "inbox" && !query ? (
        <div className="flex gap-2 px-3 pb-1">
          {(["primary", "updates"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => dispatch({ type: "MAIL_TAB", tab })}
              className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[13px] font-medium ${state.mail.tab === tab ? "border-transparent bg-[#c2e7ff] text-[#001d35]" : "border-black/15 dark:border-white/20"}`}
            >
              {tab === "primary" ? <Inbox className="h-4 w-4" /> : <Tag className="h-4 w-4" />}
              {tab === "primary" ? "Primary" : "Updates"}
              {tab === "updates" && unreadUpdates ? <span className="rounded-full bg-[#188038] px-1.5 text-[11px] text-white">{unreadUpdates} new</span> : null}
            </button>
          ))}
        </div>
      ) : null}
      <p className="px-4 pb-1 pt-2 text-[12px] font-medium uppercase text-[#5f6368]">{query ? "Search results" : folder === "sent" ? "Sent" : state.mail.tab === "primary" ? "Primary" : "Updates"}</p>
      <div
        ref={scroller}
        className="no-scrollbar flex-1 overflow-y-auto"
        onPointerDown={(event) => {
          if ((scroller.current?.scrollTop ?? 0) <= 0) start.current = event.clientY;
        }}
        onPointerMove={(event) => {
          if (start.current !== null) setPull(Math.max(0, Math.min(90, event.clientY - start.current)));
        }}
        onPointerUp={release}
        onPointerLeave={release}
      >
        <div className="flex items-center justify-center overflow-hidden transition-[height]" style={{ height: refreshing ? 48 : pull * 0.6 }}>
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white shadow dark:bg-[#303030]">
            <Loader2 className={`h-5 w-5 text-[#1a73e8] ${refreshing ? "animate-spin" : ""}`} style={!refreshing ? { transform: `rotate(${pull * 4}deg)` } : undefined} />
          </span>
        </div>
        {emails.length === 0 ? <p className="mt-16 text-center text-sm text-[#5f6368]">Nothing here</p> : null}
        {emails.map((mail) => (
          <button key={mail.id} type="button" onClick={() => dispatch({ type: "MAIL_OPEN", id: mail.id })} className="flex w-full gap-3 px-4 py-2.5 text-left active:bg-black/5 dark:active:bg-white/5">
            <SenderAvatar email={mail} />
            <div className="min-w-0 flex-1">
              <div className="flex justify-between gap-2">
                <span className={`truncate text-[16px] ${mail.unread ? "font-bold" : ""}`}>{folder === "sent" ? `To: ${mail.to}` : mail.from.name}</span>
                <span className={`shrink-0 text-[12px] ${mail.unread ? "font-bold" : "text-[#5f6368]"}`}>{formatRelativeDay(mail.at)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <div className="min-w-0">
                  <p className={`truncate text-[14px] ${mail.unread ? "font-bold" : ""}`}>{mail.subject}</p>
                  <p className="truncate text-[14px] text-[#5f6368]">{mail.preheader}</p>
                </div>
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(event) => {
                    event.stopPropagation();
                    dispatch({ type: "MAIL_STAR", id: mail.id });
                  }}
                  className="self-end p-1"
                  aria-label={mail.starred ? "Unstar" : "Star"}
                >
                  <Star className={`h-5 w-5 ${mail.starred ? "fill-[#f4b400] text-[#f4b400]" : "text-[#5f6368]"}`} />
                </span>
              </div>
              {mail.attachments.length ? (
                <div className="mt-1 flex gap-1.5 overflow-hidden">
                  {mail.attachments.map((file) => (
                    <span key={file.name} className="flex items-center gap-1 truncate rounded-full border border-black/15 px-2 py-0.5 text-[12px] dark:border-white/20">
                      <span className="rounded-sm bg-[#d93025] px-0.5 text-[8px] font-bold text-white">PDF</span>
                      <span className="truncate">{file.name}</span>
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          </button>
        ))}
        <div className="h-24" />
      </div>
      <button
        type="button"
        onClick={() => dispatch({ type: "MAIL_DRAFT", draft: { to: GURA.email, subject: "", body: "" } })}
        className="absolute bottom-10 right-4 flex items-center gap-3 rounded-2xl bg-[#c2e7ff] px-5 py-4 text-[15px] font-medium text-[#001d35] shadow-lg"
      >
        <Pencil className="h-5 w-5" /> Compose
      </button>
    </div>
  );
}

function OwnerAvatar() {
  const owner = useOwner();
  return <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#188038] text-sm font-medium text-white">{owner.firstName[0]}</span>;
}

function EmailDetail({ email }: { email: Email }) {
  const { dispatch, openUrl } = usePhone();
  const owner = useOwner();
  const replyDraft = () => dispatch({ type: "MAIL_DRAFT", draft: { to: email.from.address, subject: email.subject.startsWith("Re:") ? email.subject : `Re: ${email.subject}`, body: "", replyTo: email.id } });
  return (
    <div className="flex h-full flex-col bg-white pt-[54px] text-[#1f1f1f] dark:bg-[#1f1f1f] dark:text-[#e3e3e3]">
      <div className="flex items-center justify-between px-3 py-2">
        <button type="button" onClick={() => dispatch({ type: "MAIL_OPEN", id: null })} aria-label="Back"><ArrowLeft className="h-6 w-6" /></button>
        <div className="flex gap-5 text-[#444746] dark:text-[#c4c7c5]"><Archive className="h-5 w-5" /><Trash2 className="h-5 w-5" /><Mail className="h-5 w-5" /><MoreVertical className="h-5 w-5" /></div>
      </div>
      <div className="no-scrollbar flex-1 overflow-y-auto px-4 pb-6">
        <div className="flex items-start justify-between gap-2">
          <h1 className="text-[22px] leading-tight">
            {email.subject} <span className="rounded bg-black/5 px-1.5 py-0.5 align-middle text-[11px] text-[#444746] dark:bg-white/10">Inbox</span>
          </h1>
          <button type="button" onClick={() => dispatch({ type: "MAIL_STAR", id: email.id })} aria-label="Star">
            <Star className={`h-5 w-5 ${email.starred ? "fill-[#f4b400] text-[#f4b400]" : "text-[#5f6368]"}`} />
          </button>
        </div>
        <div className="my-4 flex items-center gap-3">
          <SenderAvatar email={email} />
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold">{email.from.name} <span className="text-[12px] font-normal text-[#5f6368]">{formatClock(email.at)}</span></p>
            <p className="truncate text-[12px] text-[#5f6368]">to {email.folder === "sent" ? email.to : owner.email ?? "me"}</p>
          </div>
          <button type="button" onClick={replyDraft} aria-label="Reply"><Reply className="h-5 w-5" /></button>
        </div>
        <EmailBodyView body={email.body} />
        {email.attachments.length ? (
          <div className="mt-4">
            <p className="mb-2 flex items-center gap-1 text-[13px] font-medium text-[#5f6368]"><Paperclip className="h-4 w-4" />{email.attachments.length} attachment{email.attachments.length > 1 ? "s" : ""}</p>
            <div className="flex flex-wrap gap-2">
              {email.attachments.map((file) => (
                <button key={file.name} type="button" onClick={() => openUrl(file.url)} className="flex w-[48%] items-center gap-2 rounded-lg border border-black/15 p-2 text-left dark:border-white/20">
                  <span className="rounded bg-[#d93025] px-1 text-[10px] font-bold text-white">PDF</span>
                  <span className="min-w-0">
                    <span className="block truncate text-[13px]">{file.name}</span>
                    <span className="text-[11px] text-[#5f6368]">{file.sizeKb} kB</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <div className="mt-6 flex gap-3">
          <button type="button" onClick={replyDraft} className="flex flex-1 items-center justify-center gap-2 rounded-full border border-black/20 py-2.5 text-[14px] font-medium dark:border-white/25"><Reply className="h-4 w-4" />Reply</button>
          <button type="button" onClick={() => dispatch({ type: "MAIL_DRAFT", draft: { to: "", subject: `Fwd: ${email.subject}`, body: "" } })} className="flex flex-1 items-center justify-center gap-2 rounded-full border border-black/20 py-2.5 text-[14px] font-medium dark:border-white/25"><Forward className="h-4 w-4" />Forward</button>
        </div>
      </div>
    </div>
  );
}

function Compose() {
  const { state, dispatch, sendEmail } = usePhone();
  const draft = state.mail.draft!;
  const owner = useOwner();
  const update = (patch: Partial<typeof draft>) => dispatch({ type: "MAIL_DRAFT", draft: { ...draft, ...patch } });
  return (
    <div className="flex h-full flex-col bg-white pt-[54px] text-[#1f1f1f] dark:bg-[#1f1f1f] dark:text-[#e3e3e3]">
      <div className="flex items-center justify-between px-3 py-2">
        <button type="button" onClick={() => dispatch({ type: "MAIL_DRAFT", draft: null })} aria-label="Discard"><ArrowLeft className="h-6 w-6" /></button>
        <div className="flex items-center gap-5">
          <Paperclip className="h-5 w-5" />
          <button type="button" disabled={!draft.to.trim() || !draft.body.trim()} onClick={() => sendEmail(draft)} className="disabled:opacity-30" aria-label="Send">
            <Send className="h-5 w-5 text-[#1a73e8]" />
          </button>
          <MoreVertical className="h-5 w-5" />
        </div>
      </div>
      <div className="flex border-b border-black/10 px-4 py-3 text-[15px] dark:border-white/15"><span className="w-16 text-[#5f6368]">From</span>{owner.email ?? `${owner.firstName.toLowerCase()}@gmail.com`}</div>
      <label className="flex border-b border-black/10 px-4 py-3 text-[15px] dark:border-white/15">
        <span className="w-16 text-[#5f6368]">To</span>
        <input value={draft.to} onChange={(event) => update({ to: event.target.value })} className="flex-1 bg-transparent outline-none" />
      </label>
      <input value={draft.subject} onChange={(event) => update({ subject: event.target.value })} placeholder="Subject" className="border-b border-black/10 bg-transparent px-4 py-3 text-[15px] outline-none dark:border-white/15" />
      <textarea value={draft.body} onChange={(event) => update({ body: event.target.value })} placeholder="Compose email" className="flex-1 resize-none bg-transparent px-4 py-3 text-[15px] outline-none" autoFocus />
    </div>
  );
}
