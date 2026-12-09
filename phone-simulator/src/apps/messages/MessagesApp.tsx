import { ArrowUp, ChevronLeft, Info, Search, SquarePen, Video } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { GURA } from "@/core/identity";
import { usePhone, type SmsThread } from "@/core/store";
import { formatClock, formatRelativeDay } from "@/core/util";
import { Avatar, LinkPreview, LinkText, TypingDots } from "../shared";

export function MessagesApp() {
  const { state } = usePhone();
  const thread = state.sms.open ? state.sms.threads[state.sms.open] : null;
  return thread ? <Conversation thread={thread} /> : <ThreadList />;
}

function ThreadList() {
  const { state, dispatch } = usePhone();
  const [query, setQuery] = useState("");
  const threads = state.sms.order
    .map((id) => state.sms.threads[id]!)
    .filter((thread) => !query || thread.name.toLowerCase().includes(query.toLowerCase()) || thread.messages.some((m) => m.body.toLowerCase().includes(query.toLowerCase())));
  return (
    <div className="flex h-full flex-col bg-white pt-[54px] text-black dark:bg-black dark:text-white">
      <div className="flex justify-between px-4 py-1 text-ios-blue">
        <span className="text-[17px]">Edit</span>
        <SquarePen className="h-6 w-6" />
      </div>
      <h1 className="px-4 text-[34px] font-bold">Messages</h1>
      <div className="mx-4 my-2 flex items-center gap-2 rounded-xl bg-[#7676801f] px-2 py-1.5 text-[#8e8e93]">
        <Search className="h-4 w-4" />
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search" className="flex-1 bg-transparent text-[17px] text-black outline-none dark:text-white" />
      </div>
      <div className="no-scrollbar flex-1 overflow-y-auto">
        {threads.map((thread) => {
          const last = thread.messages[thread.messages.length - 1];
          return (
            <button key={thread.id} type="button" onClick={() => dispatch({ type: "SMS_OPEN", id: thread.id })} className="flex w-full items-center gap-3 pl-2 text-left active:bg-black/5 dark:active:bg-white/10">
              <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${thread.unread ? "bg-ios-blue" : ""}`} />
              <Avatar name={thread.name} {...(thread.id === GURA.smsThreadId ? { src: GURA.logo } : {})} size={46} />
              <div className="min-w-0 flex-1 border-b border-black/10 py-3 pr-4 dark:border-white/15">
                <div className="flex justify-between">
                  <span className="font-semibold">{thread.name}</span>
                  <span className="text-[14px] text-[#8e8e93]">{last ? formatRelativeDay(last.at) : ""} ›</span>
                </div>
                <p className="line-clamp-2 text-[15px] text-[#8e8e93]">{thread.typing ? "typing…" : last?.body ?? ""}</p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Conversation({ thread }: { thread: SmsThread }) {
  const { dispatch, sendSms } = usePhone();
  const [draft, setDraft] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const isGura = thread.id === GURA.smsThreadId;

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [thread.messages.length, thread.typing]);

  const lastOut = [...thread.messages].reverse().find((m) => m.dir === "out");

  function send() {
    const text = draft.trim();
    if (!text) return;
    sendSms(thread.id, text);
    setDraft("");
  }

  return (
    <div className="flex h-full flex-col bg-white text-black dark:bg-black dark:text-white">
      <header className="flex flex-col items-center border-b border-black/10 bg-[#f9f9f9]/95 pb-2 pt-[54px] backdrop-blur dark:border-white/10 dark:bg-zinc-900/95">
        <div className="flex w-full items-center justify-between px-2">
          <button type="button" onClick={() => dispatch({ type: "SMS_OPEN", id: null })} className="flex items-center text-ios-blue" aria-label="Back">
            <ChevronLeft className="h-8 w-8" />
          </button>
          <div className="flex flex-col items-center">
            <Avatar name={thread.name} {...(isGura ? { src: GURA.logo } : {})} size={44} />
            <span className="mt-0.5 text-[12px]">{thread.name} ›</span>
          </div>
          <div className="flex gap-3 pr-2 text-ios-blue">
            <Video className="h-6 w-6" />
            <Info className="h-6 w-6" />
          </div>
        </div>
      </header>
      <div ref={scroller} className="no-scrollbar flex-1 space-y-1 overflow-y-auto px-3 py-3">
        <p className="pb-2 text-center text-[11px] text-[#8e8e93]">Text Message · SMS</p>
        {thread.messages.map((message, index) => {
          const prev = thread.messages[index - 1];
          const showTime = !prev || message.at - prev.at > 10 * 60_000;
          return (
            <div key={message.id} className="animate-pop-in">
              {showTime ? <p className="py-2 text-center text-[11px] text-[#8e8e93]">{new Date(message.at).toDateString() === new Date().toDateString() ? "Today" : formatRelativeDay(message.at)} {formatClock(message.at)}</p> : null}
              <div className={`flex ${message.dir === "out" ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[78%] rounded-[18px] px-3 py-2 text-[16px] leading-snug ${
                    message.dir === "out" ? "bg-[#34c759] text-white" : "bg-[#e9e9eb] text-black dark:bg-zinc-800 dark:text-white"
                  }`}
                >
                  {message.dir === "in" ? <LinkPreview text={message.body} /> : null}
                  <LinkText text={message.body} />
                </div>
              </div>
              {lastOut?.id === message.id ? (
                <p className="pr-1 pt-0.5 text-right text-[11px] text-[#8e8e93]">{message.status === "delivered" ? "Delivered" : "Sending…"}</p>
              ) : null}
            </div>
          );
        })}
        {thread.typing ? (
          <div className="flex animate-pop-in">
            <div className="rounded-[18px] bg-[#e9e9eb] px-4 py-3 text-[#8e8e93] dark:bg-zinc-800">
              <TypingDots />
            </div>
          </div>
        ) : null}
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
        className="flex items-center gap-2 px-3 pb-8 pt-2"
      >
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Text Message · SMS"
          className="flex-1 rounded-full border border-black/15 bg-transparent px-4 py-1.5 text-[16px] outline-none dark:border-white/20"
        />
        <button type="submit" disabled={!draft.trim()} aria-label="Send" className="flex h-8 w-8 items-center justify-center rounded-full bg-[#34c759] text-white disabled:opacity-40">
          <ArrowUp className="h-5 w-5" />
        </button>
      </form>
    </div>
  );
}
