import { useEffect, useState } from "react";

export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

function useBattery() {
  const [level, setLevel] = useState(0.82);
  const [charging, setCharging] = useState(false);
  useEffect(() => {
    const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number; charging: boolean; addEventListener: (name: string, fn: () => void) => void }> };
    let cancelled = false;
    void nav.getBattery?.().then((battery) => {
      const update = () => {
        if (cancelled) return;
        setLevel(battery.level);
        setCharging(battery.charging);
      };
      update();
      battery.addEventListener("levelchange", update);
      battery.addEventListener("chargingchange", update);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return { level, charging };
}

/** Status bar with live clock, signal, Wi-Fi and battery. `tone` follows the screen behind it. */
export function StatusBar({ tone, hideClock = false }: { tone: "light" | "dark"; hideClock?: boolean }) {
  const now = useNow(1000);
  const { level, charging } = useBattery();
  const color = tone === "light" ? "#ffffff" : "#000000";
  const time = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M$/i, "");
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-40 flex h-[54px] items-center justify-between px-8 pt-1 text-[16px] font-semibold" style={{ color }}>
      <span className="w-16 text-center tabular-nums">{hideClock ? "" : time}</span>
      <div className="flex items-center gap-1.5">
        <svg width="18" height="12" viewBox="0 0 18 12" aria-label="Signal">
          {[0, 1, 2, 3].map((bar) => (
            <rect key={bar} x={bar * 4.6} y={9 - bar * 3} width="3.2" height={3 + bar * 3} rx="1" fill={color} />
          ))}
        </svg>
        <svg width="16" height="12" viewBox="0 0 16 12" aria-label="Wi-Fi">
          <path d="M8 11.5 5.6 9a3.4 3.4 0 0 1 4.8 0z" fill={color} />
          <path d="M3.6 7A6.2 6.2 0 0 1 12.4 7l-1.3 1.3a4.4 4.4 0 0 0-6.2 0z" fill={color} />
          <path d="M1.4 4.8a9.3 9.3 0 0 1 13.2 0l-1.3 1.3a7.5 7.5 0 0 0-10.6 0z" fill={color} />
        </svg>
        <div className="flex items-center gap-0.5" aria-label={`Battery ${Math.round(level * 100)}%`}>
          <div className="relative h-[12px] w-[25px] rounded-[4px] border p-[1.5px]" style={{ borderColor: `${color}88` }}>
            <div className="h-full rounded-[2px]" style={{ width: `${Math.max(8, level * 100)}%`, background: charging ? "#34c759" : level < 0.2 ? "#ff3b30" : color }} />
          </div>
          <div className="h-[4px] w-[1.5px] rounded-r" style={{ background: `${color}88` }} />
        </div>
      </div>
    </div>
  );
}
