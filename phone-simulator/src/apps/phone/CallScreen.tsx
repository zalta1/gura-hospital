import { Grid3x3, MessageSquare, Mic, MicOff, Phone, PhoneOff, Plus, UserRound, Video, Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { GURA } from "@/core/identity";
import { usePhone } from "@/core/store";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"];

function useElapsed(startedAt: number | null) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!startedAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  if (!startedAt) return "00:00";
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

export function CallScreen() {
  const { state, dispatch, reply } = usePhone();
  const call = state.calls.active!;
  const [muted, setMuted] = useState(false);
  const [speaker, setSpeaker] = useState(false);
  const [keypad, setKeypad] = useState(false);
  const [digits, setDigits] = useState("");
  const [lineCount, setLineCount] = useState(0);
  const spoken = useRef(0);
  const captions = useRef<HTMLDivElement>(null);
  const elapsed = useElapsed(call.startedAt);
  const isGura = call.number === GURA.phone || call.name === GURA.name;

  // Reveal the caller's script line by line as live captions.
  useEffect(() => {
    if (call.state !== "active") return;
    setLineCount(1);
    const timer = window.setInterval(() => {
      setLineCount((count) => {
        if (count >= call.script.lines.length) {
          window.clearInterval(timer);
          return count;
        }
        return count + 1;
      });
    }, 2800);
    return () => window.clearInterval(timer);
  }, [call.state, call.id, call.script.lines.length]);

  // Speaker on: read new caption lines aloud with the browser's speech engine.
  useEffect(() => {
    const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
    if (!synth) return;
    if (!speaker || muted) {
      synth.cancel();
      spoken.current = lineCount;
      return;
    }
    while (spoken.current < lineCount) {
      const line = call.script.lines[spoken.current];
      spoken.current += 1;
      if (line) synth.speak(new SpeechSynthesisUtterance(line));
    }
  }, [speaker, muted, lineCount, call.script.lines]);

  useEffect(() => () => window.speechSynthesis?.cancel(), []);

  useEffect(() => {
    captions.current?.scrollTo({ top: captions.current.scrollHeight, behavior: "smooth" });
  }, [lineCount]);

  function press(key: string) {
    setDigits((value) => value + key);
    reply("call", call.id, key);
    if (key === "1" && call.script.options?.some((option) => option.label.toLowerCase().includes("repeat"))) {
      setLineCount(0);
      spoken.current = 0;
      window.setTimeout(() => setLineCount(call.script.lines.length), 50);
    }
  }

  function end() {
    window.speechSynthesis?.cancel();
    dispatch({ type: "CALL_END" });
    reply("call", call.id, "ended");
  }

  const avatar = isGura ? (
    <img src={GURA.logo} alt="" className="h-24 w-24 rounded-full bg-white object-contain p-1" />
  ) : (
    <span className="flex h-24 w-24 items-center justify-center rounded-full bg-white/20"><UserRound className="h-12 w-12" /></span>
  );

  if (call.state === "ringing") {
    return (
      <div className="absolute inset-0 z-[70] flex flex-col items-center bg-[linear-gradient(180deg,#1d5c4c,#06140f)] px-8 pb-16 pt-24 text-white animate-fade-in">
        {avatar}
        <p className="mt-4 text-[32px] font-medium">{call.name}</p>
        <p className="text-[17px] text-white/70">{call.number} · mobile</p>
        <div className="mt-auto flex w-full justify-around text-[13px] text-white/80">
          <span className="flex flex-col items-center gap-1"><MessageSquare className="h-6 w-6" />Message</span>
          <span className="flex flex-col items-center gap-1"><UserRound className="h-6 w-6" />Remind me</span>
        </div>
        <div className="mt-10 flex w-full justify-between px-2">
          <button type="button" onClick={() => { dispatch({ type: "CALL_DECLINE" }); reply("call", call.id, "declined"); }} className="flex flex-col items-center gap-2 text-sm">
            <span className="flex h-[74px] w-[74px] items-center justify-center rounded-full bg-[#ff3b30]"><PhoneOff className="h-8 w-8" /></span>Decline
          </button>
          <button type="button" onClick={() => dispatch({ type: "CALL_ACCEPT" })} className="flex flex-col items-center gap-2 text-sm">
            <span className="flex h-[74px] w-[74px] items-center justify-center rounded-full bg-[#34c759] animate-ring"><Phone className="h-8 w-8 fill-white" /></span>Accept
          </button>
        </div>
      </div>
    );
  }

  const controls = [
    { label: muted ? "unmute" : "mute", icon: muted ? MicOff : Mic, active: muted, onClick: () => setMuted((value) => !value) },
    { label: "keypad", icon: Grid3x3, active: keypad, onClick: () => setKeypad((value) => !value) },
    { label: "speaker", icon: Volume2, active: speaker, onClick: () => setSpeaker((value) => !value) },
    { label: "add call", icon: Plus, active: false, onClick: () => {} },
    { label: "FaceTime", icon: Video, active: false, onClick: () => {} },
    { label: "contacts", icon: UserRound, active: false, onClick: () => {} },
  ];

  return (
    <div className="absolute inset-0 z-[70] flex flex-col items-center bg-[linear-gradient(180deg,#24453c,#0a1411)] px-8 pb-14 pt-20 text-white animate-fade-in">
      {keypad ? null : avatar}
      <p className="mt-3 text-[28px] font-medium">{call.name}</p>
      <p className="text-[17px] tabular-nums text-white/70">{keypad && digits ? digits : elapsed}</p>

      {!keypad ? (
        <div ref={captions} className="no-scrollbar mt-5 max-h-[190px] w-full space-y-1.5 overflow-y-auto rounded-2xl bg-black/25 p-3 text-[14px]" aria-live="polite">
          <p className="text-[10px] uppercase tracking-wider text-white/50">Live captions</p>
          {call.script.lines.slice(0, lineCount).map((line, index) => (
            <p key={index} className="animate-pop-in">{line}</p>
          ))}
          {call.script.options?.length && lineCount >= call.script.lines.length ? (
            <p className="pt-1 text-[12px] text-gold">Open the keypad: {call.script.options.map((option) => `${option.digit} = ${option.label}`).join(" · ")}</p>
          ) : null}
        </div>
      ) : null}

      {keypad ? (
        <div className="mt-6 grid grid-cols-3 gap-x-6 gap-y-4">
          {KEYS.map((key) => (
            <button key={key} type="button" onClick={() => press(key)} className="flex h-[72px] w-[72px] items-center justify-center rounded-full bg-white/15 text-[32px] active:bg-white/40">{key}</button>
          ))}
        </div>
      ) : (
        <div className="mt-auto grid grid-cols-3 gap-x-6 gap-y-5">
          {controls.map((control) => (
            <button key={control.label} type="button" onClick={control.onClick} className="flex flex-col items-center gap-1.5 text-[12px]">
              <span className={`flex h-[72px] w-[72px] items-center justify-center rounded-full ${control.active ? "bg-white text-black" : "bg-white/15"}`}><control.icon className="h-7 w-7" /></span>
              {control.label}
            </button>
          ))}
        </div>
      )}

      <div className={`${keypad ? "mt-6" : "mt-8"} flex w-full items-center justify-center`}>
        <button type="button" onClick={end} aria-label="End call" className="flex h-[74px] w-[74px] items-center justify-center rounded-full bg-[#ff3b30]"><PhoneOff className="h-8 w-8" /></button>
        {keypad ? <button type="button" onClick={() => setKeypad(false)} className="absolute right-12 text-[15px]">Hide</button> : null}
      </div>
    </div>
  );
}
