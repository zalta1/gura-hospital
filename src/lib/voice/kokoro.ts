/**
 * Kokoro TTS & Client-Side Voice Engine
 *
 * Provides a drop-in replacement for proprietary voice providers:
 * 1. Kokoro TTS synthesis via backend/local service with audio buffer caching.
 * 2. High-quality Web Speech fallback using the browser's native natural speech synthesis (Samantha / Victoria / Google US English).
 * 3. Speech Recognition integration using webkitSpeechRecognition / SpeechRecognition.
 */

export type KokoroVoice =
  | "af_heart"
  | "af_alloy"
  | "af_aoede"
  | "af_bella"
  | "af_jessica"
  | "af_kore"
  | "af_nicole"
  | "af_nova"
  | "af_river"
  | "af_sarah"
  | "af_sky"
  | "am_adam"
  | "am_echo"
  | "am_eric"
  | "am_fenrir"
  | "am_liam"
  | "am_michael"
  | "am_onyx"
  | "am_puck";

export interface SpeakOptions {
  voice?: KokoroVoice;
  speed?: number;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (err: Error) => void;
}

class KokoroVoiceEngine {
  private audioContext: AudioContext | null = null;
  private currentSource: AudioBufferSourceNode | null = null;
  // Chrome garbage-collects a local SpeechSynthesisUtterance and then never fires
  // onend, which left the navigator stuck in "speaking" with the mic off.
  private currentUtterance: SpeechSynthesisUtterance | null = null;
  private fetchAbort: AbortController | null = null;
  private watchdog: number | null = null;
  private generation = 0;
  private isSpeaking = false;

  private getAudioContext(): AudioContext {
    if (!this.audioContext || this.audioContext.state === "closed") {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      this.audioContext = new AudioCtx();
    }
    return this.audioContext;
  }

  /** Call from a click handler (user gesture) so mobile browsers allow audio playback later. */
  unlock(): void {
    try {
      const ctx = this.getAudioContext();
      if (ctx.state === "suspended") void ctx.resume();
    } catch {
      // no Web Audio support
    }
  }

  private clearWatchdog() {
    if (this.watchdog !== null) {
      window.clearTimeout(this.watchdog);
      this.watchdog = null;
    }
  }

  /**
   * Synthesize text and play audio via Kokoro API or high-fidelity Web Speech fallback.
   * onEnd (or onError) is guaranteed to fire exactly once for the latest call, so the
   * caller can always re-open the microphone.
   */
  async speak(text: string, options: SpeakOptions = {}): Promise<void> {
    this.stop();
    const gen = ++this.generation;
    this.isSpeaking = true;
    options.onStart?.();

    let finished = false;
    const finish = (err?: Error) => {
      if (finished || gen !== this.generation) return;
      finished = true;
      this.clearWatchdog();
      this.isSpeaking = false;
      this.currentSource = null;
      this.currentUtterance = null;
      if (err) options.onError?.(err);
      else options.onEnd?.();
    };
    const armWatchdog = (ms: number) => {
      this.clearWatchdog();
      this.watchdog = window.setTimeout(() => finish(), ms);
    };

    const voice = options.voice || "af_heart";
    const speed = options.speed || 1.0;

    // 1. Attempt Kokoro backend TTS synthesis (CPU Kokoro can take several seconds; cap it).
    try {
      const abort = new AbortController();
      this.fetchAbort = abort;
      const timer = window.setTimeout(() => abort.abort(), 15000);
      const response = await fetch("/api/voice/kokoro-tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, voice, speed }),
        signal: abort.signal,
      }).finally(() => window.clearTimeout(timer));
      if (gen !== this.generation) return; // a newer speak() or stop() replaced this one

      if (
        response.ok &&
        response.headers.get("content-type")?.includes("audio")
      ) {
        const arrayBuffer = await response.arrayBuffer();
        const ctx = this.getAudioContext();
        if (ctx.state === "suspended") {
          await Promise.race([
            ctx.resume(),
            new Promise((r) => window.setTimeout(r, 800)),
          ]);
        }
        if (gen !== this.generation) return;
        if (ctx.state === "running") {
          const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
          if (gen !== this.generation) return;
          const source = ctx.createBufferSource();
          source.buffer = audioBuffer;
          source.connect(ctx.destination);
          this.currentSource = source;
          source.onended = () => finish();
          source.start(0);
          armWatchdog(audioBuffer.duration * 1000 + 3000);
          return;
        }
        // Audio context is blocked (no user gesture on mobile): fall through to Web Speech.
      }
    } catch {
      if (gen !== this.generation) return;
      // Backend Kokoro audio route not reachable, slow, or disabled; fallback to browser speech synthesis
    }

    // 2. High-fidelity browser speech synthesis fallback
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      this.currentUtterance = utterance;
      utterance.rate = speed;
      utterance.pitch = 1.0;

      const voices = window.speechSynthesis.getVoices();
      const naturalVoice = voices.find(
        (v) =>
          (v.lang.startsWith("en") &&
            (v.name.includes("Natural") ||
              v.name.includes("Google") ||
              v.name.includes("Samantha") ||
              v.name.includes("Premium"))) ||
          v.lang === "en-US",
      );
      if (naturalVoice) {
        utterance.voice = naturalVoice;
      }

      utterance.onend = () => finish();
      utterance.onerror = (e) => {
        if (e.error === "canceled" || e.error === "interrupted") finish();
        else finish(new Error(`Speech synthesis error: ${e.error}`));
      };

      window.speechSynthesis.speak(utterance);
      // Roughly 2.5 words/sec plus slack, in case the browser never fires onend.
      armWatchdog((text.split(/\s+/).length / 2.5) * 1000 + 4000);
      return;
    }

    finish();
  }

  stop(): void {
    this.generation++;
    this.clearWatchdog();
    this.fetchAbort?.abort();
    this.fetchAbort = null;
    if (this.currentSource) {
      try {
        this.currentSource.stop();
      } catch {
        // already stopped
      }
      this.currentSource = null;
    }
    this.currentUtterance = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    this.isSpeaking = false;
  }

  speaking(): boolean {
    return this.isSpeaking;
  }
}

export const kokoroVoice = new KokoroVoiceEngine();

/**
 * Creates a browser-compatible continuous speech recognition listener
 */
export function createSpeechListener(callbacks: {
  onTranscript: (text: string, isFinal: boolean) => void;
  onError: (err: unknown) => void;
  onListeningChange?: (listening: boolean) => void;
}) {
  if (typeof window === "undefined") {
    return { start: () => {}, stop: () => {} };
  }

  const SpeechRec =
    (window as unknown as { SpeechRecognition?: any }).SpeechRecognition ||
    (window as unknown as { webkitSpeechRecognition?: any })
      .webkitSpeechRecognition;

  if (!SpeechRec) {
    callbacks.onError(new Error("Browser does not support SpeechRecognition."));
    return { start: () => {}, stop: () => {} };
  }

  const recognition = new SpeechRec();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = "en-US";

  let active = false;

  recognition.onstart = () => {
    active = true;
    callbacks.onListeningChange?.(true);
  };

  recognition.onend = () => {
    callbacks.onListeningChange?.(false);
    if (active) {
      try {
        recognition.start();
      } catch {
        // restart silently
      }
    }
  };

  recognition.onerror = (event: any) => {
    if (
      event.error === "not-allowed" ||
      event.error === "service-not-allowed"
    ) {
      // Mic permission denied: stop the auto-restart loop.
      active = false;
    }
    if (event.error !== "no-speech" && event.error !== "aborted") {
      callbacks.onError(event);
    }
  };

  recognition.onresult = (event: any) => {
    let interim = "";
    let final = "";
    for (let i = event.resultIndex; i < event.results.length; ++i) {
      const part = event.results[i][0].transcript;
      if (event.results[i].isFinal) {
        final += part;
      } else {
        interim += part;
      }
    }
    const text = (final || interim).trim();
    if (text) {
      callbacks.onTranscript(text, Boolean(final));
    }
  };

  return {
    start: () => {
      active = true;
      try {
        recognition.start();
      } catch {
        // already started
      }
    },
    stop: () => {
      active = false;
      try {
        recognition.stop();
      } catch {
        // already stopped
      }
      callbacks.onListeningChange?.(false);
    },
  };
}
