import { ArrowDownLeft, ArrowUpRight, Cog } from "lucide-react";
import { usePhone } from "@/core/store";
import { formatClock } from "@/core/util";

const STYLE = {
  out: { icon: ArrowUpRight, color: "text-sky-300", label: "System → phone" },
  in: { icon: ArrowDownLeft, color: "text-emerald-300", label: "Patient → system" },
  system: { icon: Cog, color: "text-white/40", label: "Engine" },
} as const;

export function EventLog() {
  const { log } = usePhone();
  const entries = [...log].reverse();
  return (
    <div className="flex h-full flex-col text-[12px] text-white/80">
      <div className="mb-2 flex items-center justify-between px-1">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#d4a94f]">Event log</h2>
        <span className="text-white/40">{log.length}</span>
      </div>
      <div className="no-scrollbar flex-1 space-y-1.5 overflow-y-auto pr-1">
        {entries.length === 0 ? <p className="mt-6 text-center text-white/40">Play a scenario or send a message to see events here.</p> : null}
        {entries.map((entry) => {
          const style = STYLE[entry.direction];
          return (
            <div key={entry.id} className="rounded-lg border border-white/5 bg-white/[0.03] p-2 animate-pop-in" title={style.label}>
              <div className="flex items-center justify-between gap-2">
                <span className={`flex items-center gap-1 font-medium ${style.color}`}>
                  <style.icon className="h-3.5 w-3.5" />
                  {entry.channel}
                </span>
                <span className="font-mono text-[10px] text-white/40">{formatClock(entry.at)}</span>
              </div>
              <p className="mt-0.5 line-clamp-3 whitespace-pre-wrap break-words text-white/75">{entry.text}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
