import { Globe } from "lucide-react";
import { usePhone } from "@/core/store";
import { firstLink, splitLinks } from "@/core/util";
import { describeUrl } from "./chrome/router";

/** Text with tappable links that open inside the phone's Chrome. */
export function LinkText({ text, className = "", linkClassName = "underline" }: { text: string; className?: string; linkClassName?: string }) {
  const { openUrl } = usePhone();
  return (
    <span className={`whitespace-pre-wrap break-words ${className}`}>
      {splitLinks(text).map((part, index) =>
        part.url ? (
          <button
            key={index}
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              openUrl(part.url!);
            }}
            className={`break-all text-left ${linkClassName}`}
          >
            {part.text}
          </button>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </span>
  );
}

/** Rich preview card for the first link in a message. */
export function LinkPreview({ text, tone = "light" }: { text: string; tone?: "light" | "dark" }) {
  const { openUrl } = usePhone();
  const url = firstLink(text);
  const preview = url ? describeUrl(url) : null;
  if (!url || !preview) return null;
  return (
    <button
      type="button"
      onClick={() => openUrl(url)}
      className={`mb-1 block w-full overflow-hidden rounded-xl text-left ${tone === "dark" ? "bg-black/20" : "bg-black/5 dark:bg-white/10"}`}
    >
      <div className="flex h-20 items-center justify-center gap-2 bg-gradient-to-br from-gura to-gura-light">
        <img src="/gura-logo.png" alt="" className="h-10 w-10 rounded-lg bg-white object-contain" />
        <span className="text-xs font-semibold uppercase tracking-[0.14em] text-gold">Gura Hospital</span>
      </div>
      <div className="px-3 py-2">
        <p className="text-[13px] font-semibold leading-tight">{preview.title}</p>
        <p className="text-[12px] opacity-75">{preview.description}</p>
        <p className="mt-0.5 flex items-center gap-1 text-[11px] opacity-60"><Globe className="h-3 w-3" />{preview.host}</p>
      </div>
    </button>
  );
}

export function TypingDots({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 ${className}`} aria-label="typing">
      <span className="typing-dot h-2 w-2 rounded-full bg-current" />
      <span className="typing-dot h-2 w-2 rounded-full bg-current" />
      <span className="typing-dot h-2 w-2 rounded-full bg-current" />
    </span>
  );
}

export function Avatar({ name, src, size = 40, className = "" }: { name: string; src?: string; size?: number; className?: string }) {
  const letters = name
    .split(/[\s-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join("");
  if (src) return <img src={src} alt="" style={{ width: size, height: size }} className={`shrink-0 rounded-full bg-white object-contain ${className}`} />;
  return (
    <span style={{ width: size, height: size, fontSize: size * 0.38 }} className={`flex shrink-0 items-center justify-center rounded-full bg-slate-400 font-semibold text-white ${className}`}>
      {letters}
    </span>
  );
}
