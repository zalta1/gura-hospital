import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { PhoneProvider } from "@/core/store";
import { AuthProvider, useAuth } from "@/lib/auth";
import { PhoneScreen } from "@/os/PhoneScreen";
import { ControlPanel } from "@/panel/ControlPanel";
import { EventLog } from "@/panel/EventLog";

const SCREEN_W = 390;
const SCREEN_H = 844;
const BEZEL = 14;
const FRAME_W = SCREEN_W + BEZEL * 2;
const FRAME_H = SCREEN_H + BEZEL * 2;

const isEmbedded = typeof window !== "undefined" && (window.location.pathname.startsWith("/embed") || new URLSearchParams(window.location.search).has("embed"));

function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return matches;
}

/** Scales the fixed-size phone to fit its container. */
function useFitScale() {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => {
      const { width, height } = element.getBoundingClientRect();
      setScale(Math.min(1, (height - 16) / FRAME_H, (width - 16) / FRAME_W));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, scale };
}

function PhoneFrame() {
  const { ref, scale } = useFitScale();
  return (
    <div ref={ref} className="flex h-full w-full items-center justify-center">
      <div style={{ width: FRAME_W * scale, height: FRAME_H * scale }}>
        <div
          style={{ width: FRAME_W, height: FRAME_H, transform: `scale(${scale})`, transformOrigin: "top left", padding: BEZEL }}
          className="relative rounded-[64px] bg-[#111] shadow-[0_0_0_2px_#3a3a3a,0_0_0_5px_#1b1b1b,0_40px_80px_-20px_rgba(0,0,0,0.8)]"
        >
          {/* side buttons */}
          <span className="absolute -left-[5px] top-[180px] h-[34px] w-[4px] rounded-l bg-[#2a2a2a]" />
          <span className="absolute -left-[5px] top-[240px] h-[62px] w-[4px] rounded-l bg-[#2a2a2a]" />
          <span className="absolute -left-[5px] top-[314px] h-[62px] w-[4px] rounded-l bg-[#2a2a2a]" />
          <span className="absolute -right-[5px] top-[260px] h-[96px] w-[4px] rounded-r bg-[#2a2a2a]" />
          <div className="relative h-full w-full overflow-hidden rounded-[50px] bg-black" style={{ transform: "translateZ(0)" }}>
            <PhoneScreen />
            {/* dynamic island */}
            <div className="pointer-events-none absolute left-1/2 top-[11px] z-[80] h-[37px] w-[126px] -translate-x-1/2 rounded-full bg-black" />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Mobile browsers: the screen itself is the phone. */
function FullScreenPhone() {
  return (
    <div className="relative h-[100dvh] w-screen overflow-hidden" style={{ transform: "translateZ(0)" }}>
      <PhoneScreen />
    </div>
  );
}

function MobileDrawer() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"controls" | "log">("controls");
  return (
    <>
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className="fixed bottom-36 right-3 z-[100] flex items-center gap-1.5 rounded-full bg-[#d4a94f] px-3 py-2 text-[12px] font-semibold text-black shadow-xl">
          <SlidersHorizontal className="h-4 w-4" /> Demo controls
        </button>
      ) : null}
      {open ? (
        <div className="fixed inset-0 z-[100] flex items-end bg-black/40" onClick={() => setOpen(false)}>
          <div className="flex h-[78dvh] w-full flex-col rounded-t-3xl bg-[#0d1a16] p-4 animate-slide-up" onClick={(event) => event.stopPropagation()}>
            <button type="button" onClick={() => setOpen(false)} className="mx-auto mb-2 flex items-center text-white/50" aria-label="Close controls"><ChevronDown className="h-6 w-6" /></button>
            <div className="mb-3 grid grid-cols-2 rounded-lg bg-white/10 p-0.5 text-[13px] text-white">
              {(["controls", "log"] as const).map((value) => (
                <button key={value} type="button" onClick={() => setTab(value)} className={`rounded-md py-1.5 capitalize ${tab === value ? "bg-white text-black" : ""}`}>{value === "log" ? "Event log" : "Controls"}</button>
              ))}
            </div>
            <div className="no-scrollbar flex-1 overflow-y-auto">{tab === "controls" ? <ControlPanel /> : <EventLog />}</div>
          </div>
        </div>
      ) : null}
    </>
  );
}

function Layout() {
  const mobile = useMediaQuery("(max-width: 767px)");
  const { loading } = useAuth();
  if (loading) return <div className="flex h-full items-center justify-center text-sm text-white/50">Loading…</div>;

  if (isEmbedded) {
    document.body.style.background = "transparent";
    return (
      <div className="h-full bg-transparent">
        <PhoneFrame />
      </div>
    );
  }

  if (mobile) {
    return (
      <>
        <FullScreenPhone />
        <MobileDrawer />
      </>
    );
  }

  return (
    <div className="grid h-full grid-cols-[minmax(240px,300px)_1fr_minmax(320px,380px)] gap-4 bg-[radial-gradient(ellipse_at_center,#16302a_0%,#0b1512_70%)] p-4">
      <aside className="min-h-0 rounded-2xl border border-white/10 bg-black/20 p-3">
        <EventLog />
      </aside>
      <main className="min-h-0">
        <PhoneFrame />
      </main>
      <aside className="no-scrollbar min-h-0 overflow-y-auto">
        <ControlPanel />
      </aside>
    </div>
  );
}

function Providers() {
  const { getToken } = useAuth();
  return (
    <PhoneProvider embedded={isEmbedded} getToken={getToken}>
      <Layout />
    </PhoneProvider>
  );
}

export function App() {
  return (
    <AuthProvider>
      <Providers />
    </AuthProvider>
  );
}
