import { MessageCircle, Phone } from "lucide-react";
import type { AppId } from "@/core/types";

export const APP_LABELS: Record<AppId, string> = {
  phone: "Phone",
  messages: "Messages",
  whatsapp: "WhatsApp",
  gmail: "Gmail",
  chrome: "Chrome",
};

function GmailGlyph() {
  return (
    <svg viewBox="0 0 48 48" className="h-[62%] w-[62%]" aria-hidden>
      <path fill="#4285f4" d="M6 38h7V21L4 14v21a3 3 0 0 0 2 3z" />
      <path fill="#34a853" d="M35 38h7a3 3 0 0 0 2-3V14l-9 7z" />
      <path fill="#fbbc04" d="M35 12v9l9-7v-3c0-3.5-4-5.5-6.8-3.4z" />
      <path fill="#ea4335" d="M13 21v-9l11 8.2L35 12v9l-11 8.2z" />
      <path fill="#c5221f" d="M4 11v3l9 7v-9l-2.2-1.4C8 8.5 4 10.5 4 11z" />
    </svg>
  );
}

function ChromeGlyph() {
  return (
    <svg viewBox="0 0 48 48" className="h-[70%] w-[70%]" aria-hidden>
      <circle cx="24" cy="24" r="22" fill="#db4437" />
      <path fill="#0f9d58" d="M24 46A22 22 0 0 1 4.9 13L15 30.5A10 10 0 0 0 24 34z" />
      <path fill="#ffcd40" d="M43.1 13A22 22 0 0 1 24 46l10-17.4A10 10 0 0 0 34 18z" />
      <path fill="#db4437" d="M4.9 13A22 22 0 0 1 43.1 13H24a10 10 0 0 0-9 6z" />
      <circle cx="24" cy="24" r="9" fill="#fff" />
      <circle cx="24" cy="24" r="7" fill="#4285f4" />
    </svg>
  );
}

export function AppGlyph({ app, size = 60 }: { app: AppId; size?: number }) {
  const radius = Math.round(size * 0.23);
  const common = { width: size, height: size, borderRadius: radius };
  switch (app) {
    case "phone":
      return (
        <div style={common} className="flex items-center justify-center bg-gradient-to-b from-[#5bf675] to-[#0cbd2a] text-white shadow-sm">
          <Phone className="h-[52%] w-[52%] fill-white" strokeWidth={0} />
        </div>
      );
    case "messages":
      return (
        <div style={common} className="flex items-center justify-center bg-gradient-to-b from-[#67ff81] to-[#01b41f] text-white shadow-sm">
          <MessageCircle className="h-[58%] w-[58%] fill-white" strokeWidth={0} />
        </div>
      );
    case "whatsapp":
      return (
        <div style={common} className="flex items-center justify-center bg-[#25d366] shadow-sm">
          <div className="relative flex h-[62%] w-[62%] items-center justify-center rounded-full border-[3px] border-white">
            <Phone className="h-[55%] w-[55%] fill-white text-white" strokeWidth={0} />
          </div>
        </div>
      );
    case "gmail":
      return (
        <div style={common} className="flex items-center justify-center bg-white shadow-sm">
          <GmailGlyph />
        </div>
      );
    case "chrome":
      return (
        <div style={common} className="flex items-center justify-center bg-white shadow-sm">
          <ChromeGlyph />
        </div>
      );
  }
}
