import { useEffect, useState } from "react";
import { ChromeApp } from "@/apps/chrome/ChromeApp";
import { GmailApp } from "@/apps/gmail/GmailApp";
import { MessagesApp } from "@/apps/messages/MessagesApp";
import { CallScreen } from "@/apps/phone/CallScreen";
import { PhoneApp } from "@/apps/phone/PhoneApp";
import { WhatsAppApp } from "@/apps/whatsapp/WhatsAppApp";
import { usePhone } from "@/core/store";
import type { AppId } from "@/core/types";
import { Banner, GestureLayer, Recents } from "./SystemUI";
import { HomeScreen } from "./HomeScreen";
import { LockScreen } from "./LockScreen";
import { StatusBar } from "./StatusBar";

const APPS: Record<AppId, () => React.JSX.Element> = {
  phone: PhoneApp,
  messages: MessagesApp,
  whatsapp: WhatsAppApp,
  gmail: GmailApp,
  chrome: ChromeApp,
};

/** Keeps the last app mounted briefly so it can animate closed. */
function useAnimatedApp(current: AppId | null) {
  const [shown, setShown] = useState<AppId | null>(current);
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    if (current) {
      setShown(current);
      setClosing(false);
      return;
    }
    if (!shown) return;
    setClosing(true);
    const timer = window.setTimeout(() => {
      setShown(null);
      setClosing(false);
    }, 190);
    return () => window.clearTimeout(timer);
  }, [current]); // eslint-disable-line react-hooks/exhaustive-deps
  return { shown, closing };
}

/** Everything inside the glass: OS layers and apps. Sized by its parent. */
export function PhoneScreen() {
  const { state } = usePhone();
  const { shown, closing } = useAnimatedApp(state.locked ? null : state.currentApp);
  const dark = state.theme === "dark";
  const call = state.calls.active;

  // WhatsApp's header is teal, so its status bar text is white.
  const statusTone: "light" | "dark" =
    state.locked || !shown || call || closing ? "light" : dark || shown === "whatsapp" ? "light" : "dark";

  const App = shown ? APPS[shown] : null;

  return (
    <div className={`relative h-full w-full select-none overflow-hidden font-sans ${dark ? "dark" : ""}`}>
      <HomeScreen />
      {App ? (
        <div key={shown} className={`absolute inset-0 z-10 overflow-hidden bg-white dark:bg-black ${closing ? "animate-app-close" : "animate-app-open"}`}>
          <App />
        </div>
      ) : null}
      <Recents />
      {state.locked ? <LockScreen /> : null}
      <Banner />
      {call ? <CallScreen /> : null}
      <StatusBar tone={statusTone} />
      {!call ? <GestureLayer dark={state.locked || !shown || closing || dark} /> : null}
    </div>
  );
}
