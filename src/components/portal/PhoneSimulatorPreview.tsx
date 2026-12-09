import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  isSimulatorReady,
  phoneSimulatorUrl,
  type AdminToSimulator,
  type SimulatorChannel,
  type SimulatorEnrollmentPayload,
  type SimulatorOwner,
} from "@/lib/phone-simulator";

/**
 * Embeds the live phone simulator. Switching channel opens that app on the
 * phone; a new `delivery` (identified by `deliveryId`) is sent to the phone
 * through the selected channel. Falls back to `fallback` if the simulator is
 * not running.
 */
export function PhoneSimulatorPreview({
  channel,
  owner,
  delivery,
  deliveryId,
  fallback,
}: {
  channel: SimulatorChannel;
  owner: SimulatorOwner | null;
  delivery: SimulatorEnrollmentPayload | null;
  deliveryId: number;
  fallback: ReactNode;
}) {
  const baseUrl = phoneSimulatorUrl();
  const origin = useMemo(() => {
    try {
      return new URL(baseUrl).origin;
    } catch {
      return null;
    }
  }, [baseUrl]);
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const delivered = useRef(0);
  const readyRef = useRef(ready);
  readyRef.current = ready;

  useEffect(() => {
    if (!origin) {
      setUnavailable(true);
      return;
    }
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== origin || !isSimulatorReady(event.data)) return;
      setReady(true);
      setUnavailable(false);
    };
    window.addEventListener("message", onMessage);
    const timer = window.setTimeout(() => setUnavailable((current) => current || !readyRef.current), 6000);
    return () => {
      window.removeEventListener("message", onMessage);
      window.clearTimeout(timer);
    };
  }, [origin]);

  function post(message: AdminToSimulator) {
    if (!origin) return;
    frame.current?.contentWindow?.postMessage(message, origin);
  }

  // Selecting a channel opens the matching app on the phone.
  useEffect(() => {
    if (!ready) return;
    post({ source: "gura-admin", type: "open-channel", channel, ...(owner ? { owner } : {}) });
  }, [ready, channel, owner?.fullName, owner?.phone]); // eslint-disable-line react-hooks/exhaustive-deps

  // Deliver each new code once, through the channel selected at that moment.
  useEffect(() => {
    if (!ready || !delivery || deliveryId === delivered.current) return;
    delivered.current = deliveryId;
    post({ source: "gura-admin", type: "deliver-enrollment", channel, payload: delivery });
  }, [ready, delivery, deliveryId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (unavailable && !ready) {
    return (
      <div>
        <p className="mb-3 rounded-md border border-border bg-surface p-3 text-xs text-muted-foreground">
          The phone simulator is not running at {baseUrl}. Start it with <code>npm run sim:dev</code> to see the live phone. Showing the text preview instead.
        </p>
        {fallback}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center">
      <iframe
        ref={frame}
        title="Patient phone simulator"
        src={`${baseUrl}/embed`}
        className="h-[640px] w-full max-w-[340px] border-0 bg-transparent"
        allow="autoplay"
      />
      {!ready ? <p className="mt-2 text-xs text-muted-foreground">Connecting to the phone simulator…</p> : null}
    </div>
  );
}
