import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { authorizeSignedInRequest } from "@/lib/api-auth";
import { createElevenLabsSignedUrl } from "./create-signed-url";

/** Fallback if GET /api/elevenlabs/signed-url is not reachable (CSRF-safe Start RPC). */
export const getElevenLabsSignedUrl = createServerFn({ method: "GET" }).handler(async () => {
  const auth = await authorizeSignedInRequest(getRequest());
  if (!auth.authorized) {
    throw new Error(auth.reason || "Sign in required.");
  }
  return createElevenLabsSignedUrl();
});
