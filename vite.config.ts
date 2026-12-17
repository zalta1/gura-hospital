import path from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { defineConfig, type Plugin, type ViteDevServer } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import viteTsConfigPaths from "vite-tsconfig-paths";
import { nitro } from "nitro/vite";
import { authorizeHospitalMessagingAuthorization, authorizeSignedInRequest } from "./src/lib/api-auth.ts";
import { createElevenLabsSignedUrl, SignedUrlError } from "./src/lib/voice/create-signed-url.ts";
import { sendTwilioSms, TwilioSmsError } from "./src/lib/sms/twilio.ts";
import { placeTwilioColdCall, TwilioVoiceError } from "./src/lib/twilio/cold-call.ts";
import {
  getReminderJob,
  getReminderJobByReminderId,
  processDueReminderJobs,
  scheduleReminderJob,
} from "./src/lib/twilio/reminder-jobs.ts";
import type { ReminderOutboundChannel } from "./src/lib/twilio/reminder-job-types";
import { sendNotificationEmail } from "./src/lib/mail.ts";
import type { SendGmailNotificationInput } from "./src/lib/notifications/gmail-types";

import { existsSync, readFileSync } from "node:fs";

const configDir = path.dirname(fileURLToPath(import.meta.url));

/** Load unprefixed secrets from .env into process.env so /api/elevenlabs/signed-url can read ELEVENLABS_*. */
function applyLocalEnvFile(fileName = ".env") {
  const filePath = path.resolve(configDir, fileName);
  if (!existsSync(filePath)) return;
  const parsed: Record<string, string> = {};
  for (const raw of readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const i = line.indexOf("=");
    const key = line.slice(0, i).trim();
    let value = line.slice(i + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key) parsed[key] = value; // last assignment in the file wins
  }
  for (const [key, value] of Object.entries(parsed)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
}
applyLocalEnvFile();

function authorizationHeader(req: IncomingMessage): string | null {
  const value = req.headers.authorization;
  return Array.isArray(value) ? value[0] ?? null : value ?? null;
}

function requestFromNode(req: IncomingMessage): Request {
  return new Request("http://127.0.0.1", {
    headers: { authorization: authorizationHeader(req) ?? "" },
  });
}

async function rejectUnlessHospitalMessaging(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const auth = await authorizeHospitalMessagingAuthorization(authorizationHeader(req));
  if (auth.authorized) return false;
  res.statusCode = 401;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ ok: false, error: auth.reason || "Unauthorized" }));
  return true;
}

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function elevenLabsSignedUrlDevPlugin(): Plugin {
  return {
    name: "elevenlabs-signed-url",
    configureServer(server: ViteDevServer) {
      server.middlewares.use((req, res, next) => {
        const pathname = req.url?.split("?")[0];
        if (pathname !== "/api/elevenlabs/signed-url") {
          next();
          return;
        }
        if (req.method !== "GET" && req.method !== "HEAD") {
          res.statusCode = 405;
          res.end("Method Not Allowed");
          return;
        }
        void (async () => {
          const auth = await authorizeSignedInRequest(requestFromNode(req));
          if (!auth.authorized) {
            res.statusCode = 401;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ error: auth.reason || "Sign in required." }));
            return;
          }
          try {
            const body = await createElevenLabsSignedUrl();
            res.statusCode = 200;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify(body));
          } catch (err: unknown) {
            const status = err instanceof SignedUrlError ? err.status : 500;
            const message = err instanceof Error ? err.message : "Could not create a signed URL.";
            res.statusCode = status;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ error: message }));
          }
        })();
      });
    },
  };
}

function twilioSendSmsDevPlugin(): Plugin {
  return {
    name: "twilio-send-sms",
    configureServer(server: ViteDevServer) {
      server.middlewares.use((req, res, next) => {
        const pathname = req.url?.split("?")[0];
        if (pathname !== "/api/twilio/send-sms") {
          next();
          return;
        }
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end("Method Not Allowed");
          return;
        }
        void (async () => {
          if (await rejectUnlessHospitalMessaging(req, res)) return;
          try {
            const raw = await readRequestBody(req);
            const json = (raw ? JSON.parse(raw) : {}) as {
              body?: string;
              reminderId?: string;
              patientId?: string;
            };
            const result = await sendTwilioSms({
              ...(json.body ? { body: json.body } : {}),
            });
            res.statusCode = 200;
            res.setHeader("Content-Type", "application/json");
            res.end(
              JSON.stringify({
                ok: true,
                sid: result.sid,
                status: result.status,
                to: result.to,
                from: result.from,
                body: result.body,
                reminderId: json.reminderId ?? null,
                patientId: json.patientId ?? null,
              }),
            );
          } catch (err: unknown) {
            const status = err instanceof TwilioSmsError ? err.status : 500;
            const message = err instanceof Error ? err.message : "Could not send SMS.";
            res.statusCode = status;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ok: false, error: message }));
          }
        })();
      });
    },
  };
}

function twilioColdCallDevPlugin(): Plugin {
  return {
    name: "twilio-cold-call",
    configureServer(server: ViteDevServer) {
      server.middlewares.use((req, res, next) => {
        const pathname = req.url?.split("?")[0];
        if (pathname !== "/api/twilio/cold-call") {
          next();
          return;
        }
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end("Method Not Allowed");
          return;
        }
        void (async () => {
          if (await rejectUnlessHospitalMessaging(req, res)) return;
          try {
            const raw = await readRequestBody(req);
            const json = (raw ? JSON.parse(raw) : {}) as {
              sayText?: string;
              reminderId?: string;
              patientId?: string;
              drugName?: string;
              dose?: string;
              schedule?: string;
            };
            let sayText = json.sayText?.trim();
            if (!sayText && (json.drugName || json.dose || json.schedule)) {
              const parts = [
                "Hello, this is Gura Hospital with a medication reminder.",
                json.drugName ? `Please take ${json.drugName}` : "Please take your prescribed medicine",
                json.dose ? `at a dose of ${json.dose}` : null,
                json.schedule ? `on this schedule: ${json.schedule}` : null,
                "as directed by your doctor. Goodbye.",
              ].filter(Boolean);
              sayText = parts.join(" ");
            }
            const result = await placeTwilioColdCall({
              ...(sayText ? { sayText } : {}),
            });
            res.statusCode = 200;
            res.setHeader("Content-Type", "application/json");
            res.end(
              JSON.stringify({
                ok: true,
                sid: result.sid,
                status: result.status,
                to: result.to,
                from: result.from,
                sayText: result.instruction,
                instruction: result.instruction,
                reminderId: json.reminderId ?? null,
                patientId: json.patientId ?? null,
              }),
            );
          } catch (err: unknown) {
            const status = err instanceof TwilioVoiceError ? err.status : 500;
            const message = err instanceof Error ? err.message : "Could not place cold call.";
            res.statusCode = status;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ok: false, error: message }));
          }
        })();
      });
    },
  };
}

function twilioReminderSchedulerDevPlugin(): Plugin {
  return {
    name: "twilio-reminder-scheduler",
    configureServer(server: ViteDevServer) {
      const timer = setInterval(() => {
        void processDueReminderJobs().catch((err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          server.config.logger.error(`[twilio-reminder-scheduler] ${message}`);
        });
      }, 10_000);
      timer.unref?.();

      server.httpServer?.once("close", () => clearInterval(timer));

      server.middlewares.use((req, res, next) => {
        const pathname = req.url?.split("?")[0];

        if (pathname === "/api/twilio/schedule-reminder") {
          if (req.method !== "POST") {
            res.statusCode = 405;
            res.end("Method Not Allowed");
            return;
          }
          void (async () => {
            if (await rejectUnlessHospitalMessaging(req, res)) return;
            try {
              const raw = await readRequestBody(req);
              const json = (raw ? JSON.parse(raw) : {}) as {
                reminderId?: string;
                patientId?: string;
                medicationPlanId?: string | null;
                channel?: ReminderOutboundChannel;
                scheduledTime?: string;
                drugName?: string;
                dose?: string;
                schedule?: string;
              };
              if (!json.reminderId || !json.patientId || !json.channel || !json.scheduledTime) {
                res.statusCode = 400;
                res.setHeader("Content-Type", "application/json");
                res.end(
                  JSON.stringify({
                    ok: false,
                    error: "reminderId, patientId, channel, and scheduledTime are required.",
                  }),
                );
                return;
              }
              if (json.channel !== "sms" && json.channel !== "cold_call") {
                res.statusCode = 400;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({ ok: false, error: "channel must be sms or cold_call." }));
                return;
              }
              const job = await scheduleReminderJob({
                reminderId: json.reminderId,
                patientId: json.patientId,
                medicationPlanId: json.medicationPlanId ?? null,
                channel: json.channel,
                scheduledTime: json.scheduledTime,
                ...(json.drugName ? { drugName: json.drugName } : {}),
                ...(json.dose ? { dose: json.dose } : {}),
                ...(json.schedule ? { schedule: json.schedule } : {}),
              });
              res.statusCode = 200;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ ok: true, job }));
            } catch (err: unknown) {
              const message = err instanceof Error ? err.message : "Could not schedule reminder.";
              res.statusCode = 500;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ ok: false, error: message }));
            }
          })();
          return;
        }

        if (pathname === "/api/twilio/reminder-job") {
          if (req.method !== "GET" && req.method !== "HEAD") {
            res.statusCode = 405;
            res.end("Method Not Allowed");
            return;
          }
          void (async () => {
            if (await rejectUnlessHospitalMessaging(req, res)) return;
            const url = new URL(req.url ?? "/", "http://localhost");
            const jobId = url.searchParams.get("jobId");
            const reminderId = url.searchParams.get("reminderId");
            const job = jobId
              ? getReminderJob(jobId)
              : reminderId
                ? getReminderJobByReminderId(reminderId)
                : null;
            if (!job) {
              res.statusCode = 404;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ ok: false, error: "Job not found." }));
              return;
            }
            res.statusCode = 200;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ok: true, job }));
          })();
          return;
        }

        next();
      });
    },
  };
}

function gmailNotificationDevPlugin(): Plugin {
  return {
    name: "gmail-notification",
    configureServer(server: ViteDevServer) {
      server.middlewares.use((req, res, next) => {
        const pathname = req.url?.split("?")[0];
        if (pathname !== "/api/notifications/send-gmail") {
          next();
          return;
        }
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end("Method Not Allowed");
          return;
        }
        void (async () => {
          if (await rejectUnlessHospitalMessaging(req, res)) return;
          try {
            const raw = await readRequestBody(req);
            const json = (raw ? JSON.parse(raw) : {}) as SendGmailNotificationInput;
            const { type, to, bookingId, ...data } = json;
            const result = await sendNotificationEmail(type, to, data, {
              ...(bookingId !== undefined ? { bookingId } : {}),
            });
            res.statusCode = 200;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify(result));
          } catch (err: unknown) {
            const message = err instanceof Error ? err.message : "Could not send email.";
            res.statusCode = 200;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ok: false, status: "failed", error_message: message }));
          }
        })();
      });
    },
  };
}


function supabaseDevProxyPlugin(): Plugin {
  const target = process.env["VITE_SUPABASE_PROXY"] ?? "http://127.0.0.1:56521";
  const prefix = "/supabase";
  return {
    name: "supabase-dev-proxy",
    enforce: "pre",
    configureServer(server: ViteDevServer) {
      const targetUrl = new URL(target);
      const rewrite = (url: string) => {
        const sliced = url.startsWith(prefix) ? url.slice(prefix.length) : url;
        return sliced.startsWith("/") ? sliced : `/${sliced}`;
      };
      const isSupabase = (url: string | undefined) => {
        const path = (url ?? "").split("?")[0] ?? "";
        return path === prefix || path.startsWith(prefix + "/");
      };

      server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
        if (!isSupabase(req.url)) {
          next();
          return;
        }
        const preq = http.request(
          {
            hostname: targetUrl.hostname,
            port: targetUrl.port || 80,
            path: rewrite(req.url ?? "/"),
            method: req.method,
            headers: { ...req.headers, host: targetUrl.host },
          },
          (pres) => {
            res.writeHead(pres.statusCode ?? 502, pres.headers);
            pres.pipe(res);
          },
        );
        preq.on("error", (err) => {
          if (!res.headersSent) {
            res.statusCode = 502;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ error: "supabase proxy failed", message: err.message }));
          } else {
            res.end();
          }
        });
        req.pipe(preq);
      });

      server.httpServer?.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
        if (!isSupabase(req.url)) {
          return;
        }
        const preq = http.request({
          hostname: targetUrl.hostname,
          port: targetUrl.port || 80,
          path: rewrite(req.url ?? "/"),
          method: "GET",
          headers: { ...req.headers, host: targetUrl.host },
        });
        preq.on("upgrade", (pres, psocket, phead) => {
          const headerLines = Object.entries(pres.headers).flatMap(([key, value]) => {
            if (value == null) return [];
            const values = Array.isArray(value) ? value : [value];
            return values.map((item) => `${key}: ${item}`);
          });
          socket.write(`HTTP/1.1 101 Switching Protocols\r\n${headerLines.join("\r\n")}\r\n\r\n`);
          if (head.length) psocket.write(head);
          if (phead.length) socket.write(phead);
          psocket.pipe(socket);
          socket.pipe(psocket);
        });
        preq.on("error", () => {
          socket.destroy();
        });
        if (head.length) preq.write(head);
        preq.end();
      });
    },
  };
}

export default defineConfig({
  cacheDir: process.env["VITE_CACHE_DIR"] ?? "node_modules/.vite",
  resolve: {
    alias: {
      "@/components/site": path.resolve(configDir, "src/components/sites"),
    },
  },
  server: {
    port: 3001,
    // Windows resolves localhost to 127.0.0.1 first; default Vite bind was IPv6-only (::1).
    host: true,
    strictPort: true,
    allowedHosts: [".trycloudflare.com"],
    proxy: {
      "/api": {
        target: process.env["VITE_API_PROXY"] ?? "http://127.0.0.1:8000",
        changeOrigin: true,
        bypass(req) {
          const pathname = req.url?.split("?")[0] ?? "";
          if (
            pathname.startsWith("/api/elevenlabs") ||
            pathname.startsWith("/api/twilio") ||
            pathname.startsWith("/api/notifications") ||
            pathname.startsWith("/api/payments") ||
            pathname.startsWith("/api/auth") ||
            pathname.startsWith("/api/simulator") ||
            pathname.startsWith("/api/voice")
          ) {
            return req.url;
          }
          return undefined;
        },
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
      "/ws": {
        target: process.env["VITE_API_PROXY"] ?? "http://127.0.0.1:8000",
        ws: true,
        changeOrigin: true,
      },
      // Browser on a public tunnel cannot reach the local Supabase service directly.
      "/supabase": {
        target: process.env["VITE_SUPABASE_PROXY"] ?? "http://127.0.0.1:56521",
        changeOrigin: true,
        ws: true,
        rewrite: (path) => path.replace(/^\/supabase/, ""),
      },
    },
  },
  plugins: [
    supabaseDevProxyPlugin(),
    elevenLabsSignedUrlDevPlugin(),
    twilioSendSmsDevPlugin(),
    twilioColdCallDevPlugin(),
    twilioReminderSchedulerDevPlugin(),
    gmailNotificationDevPlugin(),
    viteTsConfigPaths({ projects: ["./tsconfig.json"] }),
    tanstackStart(),
    nitro(),
    viteReact(),
    tailwindcss(),
  ],
});
