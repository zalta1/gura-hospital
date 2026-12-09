import { Camera, Flashlight, Lock, LogIn, Unlock } from "lucide-react";
import { useState } from "react";
import { usePhone } from "@/core/store";
import { formatClock } from "@/core/util";
import { useAuth } from "@/lib/auth";
import { AppGlyph, APP_LABELS } from "./AppIcon";
import { LoginSheet } from "./LoginSheet";
import { useNow } from "./StatusBar";

export function LockScreen() {
  const { state, dispatch } = usePhone();
  const { patient } = useAuth();
  const now = useNow(1000);
  const [loginFor, setLoginFor] = useState<string | null | undefined>(undefined);
  const [expanded, setExpanded] = useState(false);
  const signedIn = Boolean(patient) || Boolean(state.owner);

  const open = (notificationId: string | null) => {
    if (!signedIn) {
      setLoginFor(notificationId);
      return;
    }
    if (notificationId) dispatch({ type: "OPEN_NOTIFICATION", id: notificationId });
    else dispatch({ type: "UNLOCK" });
  };

  const afterLogin = () => {
    const target = loginFor;
    setLoginFor(undefined);
    if (target) dispatch({ type: "OPEN_NOTIFICATION", id: target });
    else dispatch({ type: "UNLOCK" });
  };

  const notifications = state.notifications;
  const visible = expanded ? notifications : notifications.slice(0, 3);

  return (
    <div className="absolute inset-0 z-30 flex flex-col overflow-hidden bg-[radial-gradient(ellipse_at_top,#2f7a64_0%,#0f3d32_45%,#06140f_100%)] text-white animate-fade-in">
      <div className="mt-[64px] flex flex-col items-center">
        <div className="flex items-center gap-1.5 text-[13px] font-medium text-white/80">
          {signedIn ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
          {now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}
        </div>
        <div className="mt-0.5 text-[86px] font-semibold leading-none tracking-tight tabular-nums">
          {now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M$/i, "")}
        </div>
        {patient ? <p className="mt-2 text-xs text-white/70">{patient.fullName}</p> : null}
      </div>

      <div className="no-scrollbar mt-6 flex-1 overflow-y-auto px-3 pb-4">
        {notifications.length > 0 ? (
          <div className="mb-2 flex items-center justify-between px-2 text-[13px] text-white/80">
            <span className="font-semibold">Notifications</span>
            <div className="flex gap-3">
              {notifications.length > 3 ? (
                <button type="button" onClick={() => setExpanded((value) => !value)} className="rounded-full bg-white/15 px-2.5 py-0.5">
                  {expanded ? "Show less" : `+${notifications.length - 3} more`}
                </button>
              ) : null}
              <button type="button" onClick={() => dispatch({ type: "CLEAR_NOTIFICATIONS" })} className="rounded-full bg-white/15 px-2.5 py-0.5">
                Clear
              </button>
            </div>
          </div>
        ) : null}
        <div className="relative">
          {visible.map((notification, index) => (
            <button
              key={notification.id}
              type="button"
              onClick={() => open(notification.id)}
              className="mb-2 flex w-full items-start gap-3 rounded-[22px] bg-white/20 p-3 text-left backdrop-blur-xl transition active:scale-[0.98] animate-pop-in"
              style={!expanded && index > 0 ? { transform: `scale(${1 - index * 0.03})`, opacity: 1 - index * 0.15 } : undefined}
            >
              <AppGlyph app={notification.app} size={36} />
              <div className="min-w-0 flex-1">
                <div className="flex justify-between gap-2 text-[13px]">
                  <span className="truncate font-semibold">{notification.title}</span>
                  <span className="shrink-0 text-white/70">{formatClock(notification.at)}</span>
                </div>
                <p className="line-clamp-2 text-[13px] text-white/90">{notification.body}</p>
                <p className="mt-0.5 text-[11px] uppercase tracking-wide text-white/50">{APP_LABELS[notification.app]}</p>
              </div>
            </button>
          ))}
        </div>
      </div>

      <div className="relative flex flex-col items-center gap-3 px-8 pb-10">
        {signedIn ? (
          <button type="button" onClick={() => open(null)} className="rounded-full bg-white/20 px-6 py-2.5 text-sm font-semibold backdrop-blur-xl active:scale-95">
            Tap to unlock
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setLoginFor(null)}
            className="flex items-center gap-2 rounded-full bg-white px-6 py-3 text-sm font-semibold text-gura shadow-lg active:scale-95"
          >
            <LogIn className="h-4 w-4" /> Log in as patient
          </button>
        )}
        <div className="flex w-full justify-between">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/15 backdrop-blur"><Flashlight className="h-5 w-5" /></span>
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/15 backdrop-blur"><Camera className="h-5 w-5" /></span>
        </div>
      </div>

      {loginFor !== undefined ? <LoginSheet onClose={() => setLoginFor(undefined)} onSuccess={afterLogin} /> : null}
    </div>
  );
}
