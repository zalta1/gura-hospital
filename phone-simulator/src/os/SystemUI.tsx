import { X } from "lucide-react";
import { useRef, type PointerEvent as ReactPointerEvent } from "react";
import { usePhone } from "@/core/store";
import { formatClock } from "@/core/util";
import { AppGlyph, APP_LABELS } from "./AppIcon";

/** Heads-up banner sliding in from the top while the phone is unlocked. */
export function Banner() {
  const { state, dispatch } = usePhone();
  const banner = state.banner;
  const startY = useRef<number | null>(null);
  if (!banner || state.locked) return null;
  return (
    <div className="absolute inset-x-2 top-[52px] z-50 animate-banner-in" key={banner.id}>
      <button
        type="button"
        onPointerDown={(event) => (startY.current = event.clientY)}
        onPointerUp={(event) => {
          const moved = startY.current !== null ? event.clientY - startY.current : 0;
          startY.current = null;
          if (moved < -20) dispatch({ type: "DISMISS_BANNER" });
          else dispatch({ type: "OPEN_NOTIFICATION", id: banner.id });
        }}
        className="flex w-full items-start gap-3 rounded-[22px] bg-white/90 p-3 text-left text-slate-900 shadow-2xl backdrop-blur-xl dark:bg-zinc-800/95 dark:text-white"
      >
        <AppGlyph app={banner.app} size={38} />
        <div className="min-w-0 flex-1">
          <div className="flex justify-between gap-2 text-[13px]">
            <span className="truncate font-semibold">{banner.title}</span>
            <span className="shrink-0 text-slate-500 dark:text-zinc-400">{formatClock(banner.at)}</span>
          </div>
          <p className="line-clamp-2 text-[13px] text-slate-700 dark:text-zinc-200">{banner.body}</p>
          <p className="text-[11px] text-slate-400">{APP_LABELS[banner.app]} · now</p>
        </div>
      </button>
    </div>
  );
}

/**
 * Home indicator: swipe up to go home, a long swipe opens recents.
 * A strip on the left edge acts as the "back" gesture.
 */
export function GestureLayer({ dark }: { dark: boolean }) {
  const { state, dispatch } = usePhone();
  const home = useRef<{ y: number } | null>(null);
  const edge = useRef<{ x: number } | null>(null);

  const onHomeUp = (event: ReactPointerEvent) => {
    const start = home.current;
    home.current = null;
    if (!start) return;
    const dy = event.clientY - start.y;
    if (dy < -110) dispatch({ type: "TOGGLE_RECENTS", show: true });
    else if (dy < -25 || Math.abs(dy) < 6) dispatch({ type: "GO_HOME" });
  };

  if (state.locked) return null;
  return (
    <>
      {state.currentApp ? (
        <div
          className="absolute inset-y-24 left-0 z-30 w-3"
          onPointerDown={(event) => (edge.current = { x: event.clientX })}
          onPointerUp={(event) => {
            const start = edge.current;
            edge.current = null;
            if (start && event.clientX - start.x > 50) dispatch({ type: "BACK" });
          }}
          title="Swipe right to go back"
        />
      ) : null}
      <div
        className="absolute inset-x-0 bottom-0 z-[60] flex h-7 cursor-grab touch-none items-end justify-center pb-2"
        onPointerDown={(event) => {
          home.current = { y: event.clientY };
          try {
            (event.target as HTMLElement).setPointerCapture(event.pointerId);
          } catch {
            /* synthetic or already-released pointer */
          }
        }}
        onPointerUp={onHomeUp}
        onDoubleClick={() => dispatch({ type: "TOGGLE_RECENTS", show: true })}
        title="Swipe up: home · long swipe or double-click: recent apps"
      >
        <div className={`h-[5px] w-[134px] rounded-full ${dark ? "bg-white/80" : "bg-black/80"}`} />
      </div>
    </>
  );
}

/** Recent apps switcher. */
export function Recents() {
  const { state, dispatch } = usePhone();
  if (!state.showRecents) return null;
  return (
    <div className="absolute inset-0 z-[55] flex flex-col bg-black/60 pt-24 backdrop-blur-md animate-fade-in" onClick={() => dispatch({ type: "TOGGLE_RECENTS", show: false })}>
      {state.recents.length === 0 ? <p className="mt-40 text-center text-sm text-white/70">No recent apps</p> : null}
      <div className="no-scrollbar flex snap-x gap-4 overflow-x-auto px-10 pb-16">
        {state.recents.map((app) => (
          <div key={app} className="flex shrink-0 snap-center flex-col items-center gap-2" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center gap-2 text-sm font-medium text-white">
              <AppGlyph app={app} size={28} /> {APP_LABELS[app]}
            </div>
            <button
              type="button"
              onClick={() => dispatch({ type: "OPEN_APP", app })}
              className="flex h-[440px] w-[210px] items-center justify-center rounded-[28px] bg-white/90 shadow-2xl dark:bg-zinc-800"
            >
              <AppGlyph app={app} size={72} />
            </button>
          </div>
        ))}
      </div>
      <button type="button" className="mx-auto mb-14 rounded-full bg-white/20 p-2 text-white" aria-label="Close recents">
        <X className="h-5 w-5" />
      </button>
    </div>
  );
}
