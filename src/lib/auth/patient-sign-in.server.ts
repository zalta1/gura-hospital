import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { sendTwilioActivationSms } from "@/lib/sms/twilio";
import { normalizeKenyanPhoneNumber } from "@/lib/portal/kenya-phone";

export const MIN_PASSWORD_LENGTH = 8;
export const SIGN_IN_CODE_MESSAGE =
  "If this number is registered with Gura Hospital, we've sent a sign-in code. It expires in 5 minutes.";
export const PASSWORD_ERROR = "Phone number or password is incorrect.";
export const PASSWORD_LOCKED = "Too many attempts. Try again later.";
export const CODE_ERROR = "That code is incorrect or has expired.";

const CODE_REQUESTS_PER_PHONE = 3;
const CODE_REQUESTS_PER_IP = 10;
const CODE_REQUESTS_PER_DEVICE = 10;
const RATE_WINDOW = "15 minutes";

export type SignInSession = {
  accessToken: string;
  refreshToken: string;
};

export type SignInCodeResult = {
  message: string;
  /** Present only inside the server. HTTP responses omit this unless the test echo is on. */
  code: string | null;
};

function serviceClient() {
  const url = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"] || "";
  const key = process.env["SUPABASE_SERVICE_ROLE_KEY"] || "";
  if (!url || !key) throw new Error("Sign-in service is not configured.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function anonClient() {
  const url = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"] || "";
  const key =
    process.env["VITE_SUPABASE_ANON_KEY"] ||
    process.env["SUPABASE_ANON_KEY"] ||
    process.env["VITE_SUPABASE_PUBLISHABLE_KEY"] ||
    "";
  if (!url || !key) throw new Error("Sign-in service is not configured.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function pepper(): string {
  const configured = process.env["SIGN_IN_CODE_PEPPER"] || process.env["INTERNAL_API_SECRET"] || "";
  if (configured) return configured;
  if (process.env["NODE_ENV"] === "production") {
    throw new Error("SIGN_IN_CODE_PEPPER is required in production.");
  }
  return "gura-dev-sign-in-pepper";
}

export function hashSignInCode(phone: string, code: string): string {
  return createHash("sha256").update(`${pepper()}:${phone}:${code}`).digest("hex");
}

function hashesMatch(leftHex: string, rightHex: string): boolean {
  const left = Buffer.from(leftHex, "hex");
  const right = Buffer.from(rightHex, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

function bytea(hex: string): string {
  return `\\x${hex}`;
}

export function normalizeSignInPhone(input: string): string | null {
  try {
    return normalizeKenyanPhoneNumber(input);
  } catch {
    return null;
  }
}

export function signInCodeEchoEnabled(): boolean {
  return process.env["GURA_SIGN_IN_CODE_ECHO"] === "test" && process.env["NODE_ENV"] !== "production";
}

async function rateAllows(db: SupabaseClient, subject: string, limit: number): Promise<boolean> {
  const { data, error } = await db.rpc("consume_auth_rate", {
    p_subject: subject,
    p_limit: limit,
    p_window: RATE_WINDOW,
  });
  if (error) throw new Error(error.message);
  return data === true;
}

type LinkedPatient = { userId: string; email: string | null; authPhone: string | null; name: string };

async function linkedPatient(db: SupabaseClient, phone: string): Promise<LinkedPatient | null> {
  const { data: rows, error } = await db
    .from("patients")
    .select("profile_id, full_name")
    .eq("phone", phone)
    .not("profile_id", "is", null)
    .limit(1);
  if (error || !rows?.[0]?.profile_id) return null;
  const userId = String(rows[0].profile_id);
  const { data: profile } = await db.from("profiles").select("role").eq("id", userId).maybeSingle();
  if (profile?.role !== "patient") return null;
  const { data: authUser, error: authError } = await db.auth.admin.getUserById(userId);
  if (authError || !authUser.user) return null;
  return {
    userId,
    email: authUser.user.email ?? null,
    authPhone: authUser.user.phone ? `+${authUser.user.phone.replace(/^\+/, "")}` : null,
    name: String(rows[0].full_name ?? "Patient"),
  };
}

function twilioReady(): boolean {
  return Boolean(
    process.env["TWILIO_ACCOUNT_SID"]?.trim() &&
      process.env["TWILIO_AUTH_TOKEN"]?.trim() &&
      process.env["TWILIO_FROM_NUMBER"]?.trim(),
  );
}

async function deliverCode(db: SupabaseClient, phone: string, name: string, code: string): Promise<void> {
  const body = `Gura Hospital: Your sign-in code is ${code}. It expires in 5 minutes. If you did not request this, ignore this message.`;
  if (twilioReady()) {
    await sendTwilioActivationSms(phone, body);
    return;
  }
  await db.from("simulator_sms_outbox").insert({ phone, body: `${body} (${name.split(/\s+/)[0] ?? "Patient"})` });
}

export async function requestPatientSignInCode(input: {
  phone: string;
  ip: string;
  device: string | null;
}): Promise<SignInCodeResult> {
  const phone = normalizeSignInPhone(input.phone);
  if (!phone) return { message: SIGN_IN_CODE_MESSAGE, code: null };

  const db = serviceClient();
  const phoneAllowed = await rateAllows(db, `code-phone:${phone}`, CODE_REQUESTS_PER_PHONE);
  const ipAllowed = await rateAllows(db, `code-ip:${input.ip || "local"}`, CODE_REQUESTS_PER_IP);
  const deviceAllowed = input.device
    ? await rateAllows(db, `code-device:${input.device}`, CODE_REQUESTS_PER_DEVICE)
    : true;
  if (!phoneAllowed || !ipAllowed || !deviceAllowed) {
    return { message: SIGN_IN_CODE_MESSAGE, code: null };
  }

  const codeLocked = await db.rpc("password_is_locked", { p_subject: `code:${phone}` });
  if (codeLocked.data === true) return { message: SIGN_IN_CODE_MESSAGE, code: null };

  const patient = await linkedPatient(db, phone);
  if (!patient) return { message: SIGN_IN_CODE_MESSAGE, code: null };

  const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
  const { error } = await db.rpc("issue_sign_in_code", {
    p_phone: phone,
    p_code_hash: bytea(hashSignInCode(phone, code)),
  });
  if (error) throw new Error(error.message);
  await deliverCode(db, phone, patient.name, code);
  return { message: SIGN_IN_CODE_MESSAGE, code };
}

export async function verifyPatientSignInCode(input: { phone: string; code: string }): Promise<SignInSession> {
  const phone = normalizeSignInPhone(input.phone);
  const code = input.code.replace(/\D/g, "");
  if (!phone || code.length !== 6) throw new Error(CODE_ERROR);

  const db = serviceClient();
  const locked = await db.rpc("password_is_locked", { p_subject: `code:${phone}` });
  if (locked.data === true) throw new Error(CODE_ERROR);

  const { data, error } = await db.rpc("check_sign_in_code", {
    p_phone: phone,
    p_code_hash: bytea(hashSignInCode(phone, code)),
  });
  if (error || data !== "ok") throw new Error(CODE_ERROR);

  const patient = await linkedPatient(db, phone);
  if (!patient) throw new Error(CODE_ERROR);
  return createSession(db, patient);
}

export async function signInWithPhoneOrEmail(input: {
  identifier: string;
  password: string;
  ip: string;
}): Promise<SignInSession> {
  const identifier = input.identifier.trim();
  if (input.password.length < MIN_PASSWORD_LENGTH) throw new Error(PASSWORD_ERROR);

  const email = identifier.includes("@") ? identifier.toLowerCase() : null;
  const phone = email ? null : normalizeSignInPhone(identifier);
  if (!email && !phone) throw new Error(PASSWORD_ERROR);

  const subject = email ? `password-email:${email}` : `password-phone:${phone}`;
  const db = serviceClient();
  const locked = await db.rpc("password_is_locked", { p_subject: subject });
  if (locked.data === true) throw new Error(PASSWORD_LOCKED);

  let credentials: { email: string; password: string } | { phone: string; password: string } | null = null;
  if (email) {
    credentials = { email, password: input.password };
  } else if (phone) {
    const patient = await linkedPatient(db, phone);
    if (!patient) {
      await db.rpc("record_password_failure", { p_subject: subject });
      if ((await db.rpc("password_is_locked", { p_subject: subject })).data === true) throw new Error(PASSWORD_LOCKED);
      throw new Error(PASSWORD_ERROR);
    }
    credentials = patient.email
      ? { email: patient.email, password: input.password }
      : patient.authPhone
        ? { phone: patient.authPhone, password: input.password }
        : null;
    if (!credentials) {
      await db.rpc("record_password_failure", { p_subject: subject });
      throw new Error(PASSWORD_ERROR);
    }
  }

  const { data, error } = await anonClient().auth.signInWithPassword(credentials!);
  if (error || !data.session) {
    await db.rpc("record_password_failure", { p_subject: subject });
    if ((await db.rpc("password_is_locked", { p_subject: subject })).data === true) throw new Error(PASSWORD_LOCKED);
    throw new Error(PASSWORD_ERROR);
  }

  await db.rpc("clear_password_failures", { p_subject: subject });
  return { accessToken: data.session.access_token, refreshToken: data.session.refresh_token };
}

async function createSession(db: SupabaseClient, patient: LinkedPatient): Promise<SignInSession> {
  if (!patient.email) throw new Error(CODE_ERROR);
  const link = await db.auth.admin.generateLink({ type: "magiclink", email: patient.email });
  const tokenHash = link.data?.properties?.hashed_token;
  if (link.error || !tokenHash) throw new Error(CODE_ERROR);
  const verified = await anonClient().auth.verifyOtp({ token_hash: tokenHash, type: "magiclink" });
  if (verified.error || !verified.data.session) throw new Error(CODE_ERROR);
  return {
    accessToken: verified.data.session.access_token,
    refreshToken: verified.data.session.refresh_token,
  };
}

export function clientAddress(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip")?.trim() || "local";
}

export function deviceId(request: Request): string | null {
  const value = request.headers.get("x-gura-device")?.trim() ?? "";
  if (!/^[A-Za-z0-9-]{8,80}$/.test(value)) return null;
  return value;
}

/** Compare two hashes without leaking which one matched. Used by tests. */
export function sameHash(left: string, right: string): boolean {
  return hashesMatch(left, right);
}
