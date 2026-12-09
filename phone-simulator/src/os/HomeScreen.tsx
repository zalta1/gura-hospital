import { CalendarClock } from "lucide-react";
import { usePhone } from "@/core/store";
import type { AppId } from "@/core/types";
import { buildVisit, formatAppointment } from "@/scenarios/visit";
import { useOwner } from "./useOwner";
import { AppGlyph, APP_LABELS } from "./AppIcon";
import { useNow } from "./StatusBar";

function useBadges(): Record<AppId, number> {
  const { state } = usePhone();
  return {
    phone: state.calls.recents.filter((call) => call.kind === "missed" && Date.now() - call.at < 3_600_000).length,
    messages: Object.values(state.sms.threads).reduce((sum, thread) => sum + thread.unread, 0),
    whatsapp: Object.values(state.wa.chats).reduce((sum, chat) => sum + chat.unread, 0),
    gmail: state.mail.emails.filter((mail) => mail.unread && mail.folder === "inbox").length,
    chrome: 0,
  };
}

function Icon({ app, badge, labelled = true }: { app: AppId; badge: number; labelled?: boolean }) {
  const { dispatch } = usePhone();
  return (
    <button type="button" onClick={() => dispatch({ type: "OPEN_APP", app })} className="flex flex-col items-center gap-1 active:scale-90 transition">
      <span className="relative">
        <AppGlyph app={app} />
        {badge > 0 ? (
          <span className="absolute -right-1.5 -top-1.5 flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-[#ff3b30] px-1.5 text-[13px] font-semibold text-white">{badge}</span>
        ) : null}
      </span>
      {labelled ? <span className="text-[12px] font-medium text-white drop-shadow">{APP_LABELS[app]}</span> : null}
    </button>
  );
}

export function HomeScreen() {
  const badges = useBadges();
  const owner = useOwner();
  const now = useNow(30_000);
  const visit = buildVisit(owner);

  return (
    <div className="absolute inset-0 flex flex-col bg-[linear-gradient(160deg,#1d5c4c_0%,#0f3d32_40%,#3b2a12_100%)] px-6 pt-[70px]">
      <div className="grid grid-cols-2 gap-4">
        <div className="flex aspect-square flex-col justify-between rounded-[26px] bg-white/15 p-4 text-white backdrop-blur-xl">
          <div className="text-[13px] font-semibold uppercase text-[#ff6b5e]">{now.toLocaleDateString([], { weekday: "long" })}</div>
          <div className="text-[52px] font-light leading-none">{now.getDate()}</div>
          <div className="text-[12px] text-white/80">{now.toLocaleDateString([], { month: "long", year: "numeric" })}</div>
        </div>
        <div className="flex aspect-square flex-col justify-between rounded-[26px] bg-white/90 p-4 text-gura">
          <div className="flex items-center gap-2">
            <img src="/gura-logo.png" alt="" className="h-7 w-7 rounded-lg bg-white object-contain" />
            <span className="text-[11px] font-semibold uppercase tracking-wider text-gold">Gura</span>
          </div>
          <div>
            <p className="text-[11px] text-slate-500">Next visit</p>
            <p className="text-[15px] font-semibold leading-tight">{visit.ticket}</p>
            <p className="mt-1 flex items-center gap-1 text-[11px] text-slate-600"><CalendarClock className="h-3 w-3" />{formatAppointment(visit.appointmentAt)}</p>
          </div>
        </div>
      </div>
      <p className="mt-1 grid grid-cols-2 text-center text-[12px] font-medium text-white">
        <span>Calendar</span>
        <span>Gura Hospital</span>
      </p>

      <div className="mt-6 grid grid-cols-4 gap-y-6">
        <Icon app="whatsapp" badge={badges.whatsapp} />
        <Icon app="gmail" badge={badges.gmail} />
      </div>

      <div className="mt-auto mb-7 flex justify-around rounded-[32px] bg-white/20 px-3 py-3 backdrop-blur-2xl">
        <Icon app="phone" badge={badges.phone} labelled={false} />
        <Icon app="messages" badge={badges.messages} labelled={false} />
        <Icon app="chrome" badge={badges.chrome} labelled={false} />
      </div>
    </div>
  );
}
