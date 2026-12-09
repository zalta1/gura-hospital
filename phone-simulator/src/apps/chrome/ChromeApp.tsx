import { ArrowLeft, ArrowRight, Home, Info, Lock, MoreVertical, Plus, RotateCw, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { GURA, PORTAL } from "@/core/identity";
import { usePhone } from "@/core/store";
import { normaliseInput, pageTitle, parseUrl } from "./router";
import { PageView } from "./pages";

export function ChromeApp() {
  const { state, dispatch } = usePhone();
  const tab = state.chrome.tabs.find((entry) => entry.id === state.chrome.active) ?? state.chrome.tabs[0]!;
  const url = tab.history[tab.index] ?? "chrome://newtab";
  const parsed = parseUrl(url);
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState(url);
  const [loading, setLoading] = useState(false);

  // Each navigation shows the loading bar briefly before the page appears.
  useEffect(() => {
    setInput(url);
    setEditing(false);
    if (url === "chrome://newtab") {
      setLoading(false);
      return;
    }
    setLoading(true);
    const timer = window.setTimeout(() => setLoading(false), 650);
    return () => window.clearTimeout(timer);
  }, [url, state.chrome.navNonce]);

  if (state.chrome.showTabs) return <TabSwitcher />;

  const display = parsed.page === "newtab" ? "" : parsed.host + (parsed.path === "/" ? "" : parsed.path);

  return (
    <div className="flex h-full flex-col bg-white pt-[54px] text-[#1f1f1f] dark:bg-[#202124] dark:text-[#e8eaed]">
      <div className="relative flex items-center gap-2 px-2 pb-2">
        <button type="button" onClick={() => dispatch({ type: "CHROME_OPEN", url: "chrome://newtab" })} aria-label="Home" className="p-1"><Home className="h-5 w-5" /></button>
        <form
          className="flex min-w-0 flex-1 items-center gap-2 rounded-full bg-[#f1f3f4] px-3 py-2 dark:bg-[#303134]"
          onSubmit={(event) => {
            event.preventDefault();
            dispatch({ type: "CHROME_OPEN", url: normaliseInput(input) });
          }}
        >
          {editing || parsed.page === "newtab" ? (
            <Search className="h-4 w-4 shrink-0 text-[#5f6368]" />
          ) : parsed.secure ? (
            <Lock className="h-3.5 w-3.5 shrink-0 text-[#5f6368]" aria-label="Connection is secure" />
          ) : (
            <Info className="h-4 w-4 shrink-0 text-[#5f6368]" aria-label="Not secure" />
          )}
          <input
            value={editing ? input : display}
            onFocus={(event) => {
              setEditing(true);
              setInput(parsed.page === "newtab" ? "" : url);
              requestAnimationFrame(() => event.target.select());
            }}
            onBlur={() => window.setTimeout(() => setEditing(false), 150)}
            onChange={(event) => setInput(event.target.value)}
            placeholder="Search or type URL"
            className="min-w-0 flex-1 bg-transparent text-[15px] outline-none"
            inputMode="url"
          />
          {editing && input ? <button type="button" onClick={() => setInput("")} aria-label="Clear"><X className="h-4 w-4" /></button> : null}
        </form>
        <button type="button" onClick={() => dispatch({ type: "CHROME_NEW_TAB" })} aria-label="New tab" className="p-1"><Plus className="h-5 w-5" /></button>
        <button type="button" onClick={() => dispatch({ type: "CHROME_SHOW_TABS", show: true })} aria-label="Tabs" className="flex h-6 w-6 items-center justify-center rounded-md border-2 border-current text-[11px] font-bold">
          {state.chrome.tabs.length}
        </button>
        <MoreVertical className="h-5 w-5" />
        {loading ? <div className="absolute inset-x-0 -bottom-0.5 h-[3px] bg-transparent"><div className="h-full bg-[#1a73e8] animate-load-bar" /></div> : null}
      </div>
      <div className="no-scrollbar flex-1 overflow-y-auto border-t border-black/10 dark:border-white/10">
        {loading && parsed.page !== "newtab" ? <div className="h-full bg-white dark:bg-[#202124]" /> : <div key={`${url}-${state.chrome.navNonce}`} className="animate-fade-in"><PageView parsed={parsed} /></div>}
      </div>
      <div className="flex items-center justify-around border-t border-black/10 pb-7 pt-2 dark:border-white/10">
        <button type="button" disabled={tab.index === 0} onClick={() => dispatch({ type: "CHROME_BACK" })} aria-label="Back" className="p-2 disabled:opacity-30"><ArrowLeft className="h-5 w-5" /></button>
        <button type="button" disabled={tab.index >= tab.history.length - 1} onClick={() => dispatch({ type: "CHROME_FORWARD" })} aria-label="Forward" className="p-2 disabled:opacity-30"><ArrowRight className="h-5 w-5" /></button>
        <button type="button" onClick={() => dispatch({ type: "CHROME_RELOAD" })} aria-label="Refresh" className="p-2"><RotateCw className="h-5 w-5" /></button>
        <button type="button" onClick={() => dispatch({ type: "CHROME_OPEN", url: `${PORTAL}/` })} aria-label="Gura portal" className="p-1"><img src={GURA.logo} alt="" className="h-6 w-6 rounded bg-white object-contain" /></button>
      </div>
    </div>
  );
}

function TabSwitcher() {
  const { state, dispatch } = usePhone();
  return (
    <div className="flex h-full flex-col bg-[#dee1e6] pt-[54px] dark:bg-[#121212]">
      <div className="flex items-center justify-between px-4 py-2 text-[15px] font-medium text-[#1f1f1f] dark:text-white">
        <button type="button" onClick={() => dispatch({ type: "CHROME_NEW_TAB" })} className="flex items-center gap-1"><Plus className="h-5 w-5" />New tab</button>
        <button type="button" onClick={() => dispatch({ type: "CHROME_SHOW_TABS", show: false })} className="text-[#1a73e8]">Done</button>
      </div>
      <div className="no-scrollbar grid flex-1 grid-cols-2 content-start gap-3 overflow-y-auto p-3">
        {state.chrome.tabs.map((tab) => {
          const parsed = parseUrl(tab.history[tab.index] ?? "chrome://newtab");
          return (
            <div key={tab.id} className={`overflow-hidden rounded-xl bg-white shadow dark:bg-[#303134] ${tab.id === state.chrome.active ? "ring-2 ring-[#1a73e8]" : ""}`}>
              <div className="flex items-center justify-between gap-1 px-2 py-1.5 text-[12px] dark:text-white">
                <span className="truncate">{pageTitle(parsed.page)}</span>
                <button type="button" onClick={() => dispatch({ type: "CHROME_CLOSE_TAB", id: tab.id })} aria-label="Close tab"><X className="h-4 w-4" /></button>
              </div>
              <button type="button" onClick={() => dispatch({ type: "CHROME_SWITCH_TAB", id: tab.id })} className="flex h-36 w-full flex-col items-center justify-center gap-2 bg-[#f8f9fa] text-[11px] text-[#5f6368] dark:bg-[#202124]">
                <img src={GURA.logo} alt="" className="h-10 w-10 rounded-lg bg-white object-contain" />
                {parsed.host || "New tab"}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
