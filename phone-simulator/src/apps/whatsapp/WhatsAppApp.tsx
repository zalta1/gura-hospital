import { ArrowLeft, BadgeCheck, Camera, Check, CheckCheck, FileText, Mic, MoreVertical, Paperclip, Phone, Search, Send, ShieldCheck, Smile, Video } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { GURA } from "@/core/identity";
import { usePhone, type WaChat, type WaMessage } from "@/core/store";
import { formatClock, formatRelativeDay } from "@/core/util";
import { Avatar, LinkPreview, LinkText, TypingDots } from "../shared";

export function WhatsAppApp() {
  const { state } = usePhone();
  const chat = state.wa.open ? state.wa.chats[state.wa.open] : null;
  return chat ? <Conversation chat={chat} /> : <ChatList />;
}

function Ticks({ status }: { status: WaMessage["status"] }) {
  if (status === "sent") return <Check className="h-4 w-4 text-[#8696a0]" aria-label="Sent" />;
  if (status === "delivered") return <CheckCheck className="h-4 w-4 text-[#8696a0]" aria-label="Delivered" />;
  if (status === "read") return <CheckCheck className="h-4 w-4 text-[#53bdeb]" aria-label="Read" />;
  return null;
}

function preview(message: WaMessage | undefined) {
  if (!message) return "";
  const content = message.content;
  if (content.kind === "text") return content.text;
  if (content.kind === "image") return `📷 ${content.caption ?? "Photo"}`;
  return `📄 ${content.title}`;
}

function lastSeen(chat: WaChat) {
  if (chat.typing) return "typing…";
  if (chat.business) return "Business account";
  return Date.now() - chat.lastSeenAt < 60_000 ? "online" : `last seen ${formatRelativeDay(chat.lastSeenAt) === formatClock(chat.lastSeenAt) ? "today at " : ""}${formatRelativeDay(chat.lastSeenAt)}`;
}

function ChatList() {
  const { state, dispatch } = usePhone();
  const [tab, setTab] = useState<"Chats" | "Updates" | "Calls">("Chats");
  return (
    <div className="flex h-full flex-col bg-white text-[#111b21] dark:bg-[#111b21] dark:text-[#e9edef]">
      <header className="bg-wa-teal pt-[54px] text-white dark:bg-[#202c33]">
        <div className="flex items-center justify-between px-4 py-2">
          <h1 className="text-[22px] font-semibold">WhatsApp</h1>
          <div className="flex gap-5"><Camera className="h-5 w-5" /><Search className="h-5 w-5" /><MoreVertical className="h-5 w-5" /></div>
        </div>
        <div className="flex">
          {(["Chats", "Updates", "Calls"] as const).map((name) => (
            <button key={name} type="button" onClick={() => setTab(name)} className={`flex-1 border-b-[3px] py-2.5 text-[15px] font-semibold ${tab === name ? "border-white" : "border-transparent text-white/70"}`}>
              {name}
            </button>
          ))}
        </div>
      </header>
      {tab !== "Chats" ? (
        <p className="mt-20 px-10 text-center text-sm text-[#667781]">No {tab.toLowerCase()} yet.</p>
      ) : (
        <div className="no-scrollbar flex-1 overflow-y-auto">
          {state.wa.order.map((id) => {
            const chat = state.wa.chats[id]!;
            const last = chat.messages[chat.messages.length - 1];
            return (
              <button key={chat.id} type="button" onClick={() => dispatch({ type: "WA_OPEN", id: chat.id })} className="flex w-full items-center gap-3 px-4 py-2.5 text-left active:bg-black/5 dark:active:bg-white/5">
                <Avatar name={chat.name} {...(chat.business ? { src: GURA.logo } : {})} size={50} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1 truncate text-[17px] font-medium">
                      {chat.name}
                      {chat.verified ? <BadgeCheck className="h-4 w-4 shrink-0 fill-[#25d366] text-white" aria-label="Verified business" /> : null}
                    </span>
                    <span className={`text-[12px] ${chat.unread ? "font-semibold text-[#25d366]" : "text-[#667781]"}`}>{last ? formatRelativeDay(last.at) : ""}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1 text-[14px] text-[#667781]">
                      {last?.dir === "out" ? <Ticks status={last.status} /> : null}
                      <span className={`truncate ${chat.typing ? "text-[#25d366]" : ""}`}>{chat.typing ? "typing…" : preview(last)}</span>
                    </span>
                    {chat.unread ? <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-[#25d366] px-1.5 text-[12px] font-semibold text-white">{chat.unread}</span> : null}
                  </div>
                </div>
              </button>
            );
          })}
          <p className="flex items-center justify-center gap-1 py-6 text-[12px] text-[#667781]"><ShieldCheck className="h-3.5 w-3.5" />Your personal messages are end-to-end encrypted</p>
        </div>
      )}
    </div>
  );
}

function Bubble({ message }: { message: WaMessage }) {
  const { openUrl } = usePhone();
  const out = message.dir === "out";
  const content = message.content;
  const meta = (
    <span className="ml-2 inline-flex translate-y-1 items-center gap-0.5 float-right text-[11px] text-[#667781] dark:text-[#8696a0]">
      {formatClock(message.at)}
      {out ? <Ticks status={message.status} /> : null}
    </span>
  );
  return (
    <div className={`flex ${out ? "justify-end" : "justify-start"} animate-pop-in`}>
      <div className={`max-w-[82%] rounded-lg px-2 py-1.5 text-[15px] shadow-sm ${out ? "rounded-tr-none bg-wa-bubble dark:bg-[#005c4b]" : "rounded-tl-none bg-white dark:bg-[#202c33]"}`}>
        {content.kind === "text" ? (
          <>
            {!out ? <LinkPreview text={content.text} /> : null}
            <LinkText text={content.text} linkClassName="text-[#027eb5] underline dark:text-[#53bdeb]" />
            {meta}
          </>
        ) : content.kind === "image" ? (
          <>
            <img src={content.src} alt={content.caption ?? "Image"} className="mb-1 max-h-56 w-full rounded-md object-cover" />
            {content.caption ? <span>{content.caption}</span> : null}
            {meta}
          </>
        ) : (
          <>
            <button type="button" onClick={() => openUrl(content.url)} className="flex w-64 max-w-full items-center gap-3 rounded-md bg-black/5 p-2.5 text-left dark:bg-white/10">
              <span className="flex h-11 w-9 shrink-0 flex-col items-center justify-center rounded bg-[#e53935] text-[9px] font-bold text-white"><FileText className="h-4 w-4" />PDF</span>
              <span className="min-w-0">
                <span className="block truncate text-[14px] font-medium">{content.title}</span>
                <span className="text-[12px] text-[#667781]">{content.pages} page{content.pages > 1 ? "s" : ""} · {content.sizeKb} kB · PDF</span>
              </span>
            </button>
            {content.caption ? <p className="mt-1">{content.caption}</p> : null}
            {meta}
          </>
        )}
      </div>
    </div>
  );
}

function Conversation({ chat }: { chat: WaChat }) {
  const { dispatch, sendWhatsApp } = usePhone();
  const [draft, setDraft] = useState("");
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [chat.messages.length, chat.typing]);

  function send() {
    const text = draft.trim();
    if (!text) return;
    sendWhatsApp(chat.id, text);
    setDraft("");
  }

  return (
    <div className="flex h-full flex-col text-[#111b21] dark:text-[#e9edef]">
      <header className="flex items-center gap-2 bg-wa-teal px-2 pb-2 pt-[54px] text-white dark:bg-[#202c33]">
        <button type="button" onClick={() => dispatch({ type: "WA_OPEN", id: null })} aria-label="Back"><ArrowLeft className="h-6 w-6" /></button>
        <Avatar name={chat.name} {...(chat.business ? { src: GURA.logo } : {})} size={38} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1 truncate text-[16px] font-semibold">
            {chat.name}
            {chat.verified ? <BadgeCheck className="h-4 w-4 shrink-0 fill-[#25d366] text-wa-teal" aria-label="Verified business" /> : null}
          </p>
          <p className="truncate text-[12px] text-white/80">{lastSeen(chat)}</p>
        </div>
        <Video className="h-5 w-5" />
        <Phone className="ml-4 h-5 w-5" />
        <MoreVertical className="ml-3 h-5 w-5" />
      </header>
      <div ref={scroller} className="no-scrollbar flex-1 space-y-1.5 overflow-y-auto bg-[#efeae2] px-3 py-3 dark:bg-[#0b141a]" style={{ backgroundImage: "radial-gradient(rgba(0,0,0,0.04) 1px, transparent 1px)", backgroundSize: "16px 16px" }}>
        {chat.business ? (
          <div className="mx-auto mb-2 max-w-[90%] rounded-lg bg-[#fff5c4] px-3 py-2 text-center text-[12px] text-[#54656f] dark:bg-[#182229] dark:text-[#ffd279]">
            <ShieldCheck className="mr-1 inline h-3.5 w-3.5" />
            This business uses a secure service from Meta to manage this chat. Tap to learn more.
          </div>
        ) : null}
        {chat.business ? (
          <div className="mx-auto mb-3 flex max-w-[85%] flex-col items-center rounded-lg bg-white p-3 text-center shadow-sm dark:bg-[#202c33]">
            <img src={GURA.logo} alt="" className="h-14 w-14 rounded-full bg-white object-contain ring-1 ring-black/10" />
            <p className="mt-1 flex items-center gap-1 font-semibold">{chat.name}<BadgeCheck className="h-4 w-4 fill-[#25d366] text-white" /></p>
            <p className="text-[12px] text-[#667781]">{chat.about}</p>
            <p className="text-[12px] text-[#667781]">{GURA.whatsapp}</p>
          </div>
        ) : null}
        {chat.messages.map((message, index) => {
          const prev = chat.messages[index - 1];
          const newDay = !prev || new Date(prev.at).toDateString() !== new Date(message.at).toDateString();
          return (
            <div key={message.id}>
              {newDay ? (
                <p className="my-2 text-center">
                  <span className="rounded-md bg-white px-2 py-1 text-[11px] uppercase text-[#54656f] shadow-sm dark:bg-[#182229] dark:text-[#8696a0]">
                    {new Date(message.at).toDateString() === new Date().toDateString() ? "Today" : new Date(message.at).toLocaleDateString()}
                  </span>
                </p>
              ) : null}
              <Bubble message={message} />
            </div>
          );
        })}
        {chat.typing ? (
          <div className="flex animate-pop-in">
            <div className="rounded-lg rounded-tl-none bg-white px-3 py-2.5 text-[#8696a0] shadow-sm dark:bg-[#202c33]"><TypingDots /></div>
          </div>
        ) : null}
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
        className="flex items-end gap-1.5 bg-[#efeae2] px-1.5 pb-8 pt-1.5 dark:bg-[#0b141a]"
      >
        <div className="flex flex-1 items-center gap-2 rounded-full bg-white px-3 py-2 dark:bg-[#202c33]">
          <Smile className="h-5 w-5 text-[#54656f]" />
          <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Message" className="min-w-0 flex-1 bg-transparent text-[16px] outline-none" />
          <Paperclip className="h-5 w-5 text-[#54656f]" />
          {!draft ? <Camera className="h-5 w-5 text-[#54656f]" /> : null}
        </div>
        <button type="submit" aria-label={draft ? "Send" : "Voice message"} className="flex h-11 w-11 items-center justify-center rounded-full bg-[#00a884] text-white">
          {draft ? <Send className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
        </button>
      </form>
    </div>
  );
}
