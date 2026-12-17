import assert from "node:assert/strict";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import test from "node:test";
import {
  CODE_ERROR,
  PASSWORD_ERROR,
  PASSWORD_LOCKED,
  SIGN_IN_CODE_MESSAGE,
  requestPatientSignInCode,
  signInCodeEchoEnabled,
  signInWithPhoneOrEmail,
  verifyPatientSignInCode,
} from "./patient-sign-in.server.ts";

const PHONE = "+254701007919";
const PASSWORD = "GuraPatient2026!";
const UNKNOWN = "+254711111111";

function envReady(): boolean {
  const url = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"] || "";
  const service = process.env["SUPABASE_SERVICE_ROLE_KEY"] || "";
  const anon = process.env["VITE_SUPABASE_ANON_KEY"] || process.env["SUPABASE_ANON_KEY"] || "";
  return Boolean(url && service && anon);
}

function service(): SupabaseClient {
  return createClient(process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"] || "", process.env["SUPABASE_SERVICE_ROLE_KEY"] || "", {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

test("sign-in code responses do not reveal whether a number is registered", async (t) => {
  if (!envReady()) {
    t.skip("local Supabase keys are required");
    return;
  }
  const known = await requestPatientSignInCode({ phone: PHONE, ip: "enum-a", device: "device-enum-a" });
  const unknown = await requestPatientSignInCode({ phone: UNKNOWN, ip: "enum-b", device: "device-enum-b" });
  assert.equal(known.message, SIGN_IN_CODE_MESSAGE);
  assert.equal(unknown.message, known.message);
  assert.equal(unknown.code, null);
  assert.match(known.code ?? "", /^\d{6}$/);
  assert.equal(known.message.includes(known.code ?? "none"), false);
  assert.equal(signInCodeEchoEnabled(), false);
});

async function clearSignInLimits(db: SupabaseClient) {
  await db.from("patient_auth_attempts").delete().neq("subject", "");
  await db.from("patient_sign_in_codes").delete().neq("phone", "");
}

test("sign-in codes expire, work once, and lock after five wrong attempts", async (t) => {
  if (!envReady()) {
    t.skip("local Supabase keys are required");
    return;
  }
  const db = service();
  await clearSignInLimits(db);
  const issued = await requestPatientSignInCode({ phone: "0701007919", ip: "code-flow", device: "device-code-flow" });
  const issuedCode = issued.code ?? "";
  assert.match(issuedCode, /^\d{6}$/);
  const session = await verifyPatientSignInCode({ phone: PHONE, code: issuedCode });
  assert.ok(session.accessToken);
  await assert.rejects(() => verifyPatientSignInCode({ phone: PHONE, code: issuedCode }), new RegExp(CODE_ERROR));

  const again = await requestPatientSignInCode({ phone: PHONE, ip: "code-flow-2", device: "device-code-flow-2" });
  const expiredCode = again.code ?? "";
  assert.match(expiredCode, /^\d{6}$/);
  await db.from("patient_sign_in_codes").update({ expires_at: new Date(Date.now() - 60_000).toISOString() }).eq("phone", PHONE).is("used_at", null);
  await assert.rejects(() => verifyPatientSignInCode({ phone: PHONE, code: expiredCode }), new RegExp(CODE_ERROR));

  const locked = await requestPatientSignInCode({ phone: PHONE, ip: "code-flow-3", device: "device-code-flow-3" });
  const lockedCode = locked.code ?? "";
  assert.match(lockedCode, /^\d{6}$/);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await assert.rejects(() => verifyPatientSignInCode({ phone: PHONE, code: "000000" }), new RegExp(CODE_ERROR));
  }
  await assert.rejects(() => verifyPatientSignInCode({ phone: PHONE, code: lockedCode }), new RegExp(CODE_ERROR));
  const { data: stored } = await db.from("patient_sign_in_codes").select("code_hash, locked").eq("phone", PHONE).order("created_at", { ascending: false }).limit(1);
  assert.equal(stored?.[0]?.locked, true);
  assert.equal(JSON.stringify(stored).includes(locked.code!), false);
});

test("code requests are rate-limited per phone and per IP without a different message", async (t) => {
  if (!envReady()) {
    t.skip("local Supabase keys are required");
    return;
  }
  const db = service();
  await clearSignInLimits(db);
  const codes: Array<string | null> = [];
  for (let i = 0; i < 4; i += 1) {
    const result = await requestPatientSignInCode({ phone: PHONE, ip: `rate-phone-${i}`, device: `device-rate-${i}` });
    assert.equal(result.message, SIGN_IN_CODE_MESSAGE);
    codes.push(result.code);
  }
  assert.equal(codes.filter(Boolean).length, 3);
  assert.equal(codes[3], null);

  await clearSignInLimits(db);
  for (let i = 0; i < 10; i += 1) {
    const result = await requestPatientSignInCode({
      phone: `+2547${String(20000000 + i).padStart(8, "0")}`,
      ip: "rate-ip",
      device: null,
    });
    assert.equal(result.message, SIGN_IN_CODE_MESSAGE);
  }
  const blocked = await requestPatientSignInCode({ phone: PHONE, ip: "rate-ip", device: "device-rate-ip" });
  assert.equal(blocked.message, SIGN_IN_CODE_MESSAGE);
  assert.equal(blocked.code, null);
});

test("password sign-in uses the registered phone, hides unknown numbers, and locks out", async (t) => {
  if (!envReady()) {
    t.skip("local Supabase keys are required");
    return;
  }
  await assert.rejects(() => signInWithPhoneOrEmail({ identifier: PHONE, password: "short", ip: "pw-1" }), new RegExp(PASSWORD_ERROR));
  const unknown = await signInWithPhoneOrEmail({ identifier: UNKNOWN, password: "long-enough-password", ip: "pw-unknown" }).then(
    () => "signed-in",
    (error: Error) => error.message,
  );
  const wrong = await signInWithPhoneOrEmail({ identifier: PHONE, password: "wrong-password-1", ip: "pw-wrong" }).then(
    () => "signed-in",
    (error: Error) => error.message,
  );
  assert.equal(unknown, PASSWORD_ERROR);
  assert.equal(wrong, PASSWORD_ERROR);

  const ok = await signInWithPhoneOrEmail({ identifier: "0701007919", password: PASSWORD, ip: "pw-ok" });
  assert.ok(ok.accessToken);

  for (let attempt = 0; attempt < 4; attempt += 1) {
    await assert.rejects(
      () => signInWithPhoneOrEmail({ identifier: PHONE, password: `wrong-password-${attempt}`, ip: "pw-lock" }),
      new RegExp(PASSWORD_ERROR),
    );
  }
  await assert.rejects(
    () => signInWithPhoneOrEmail({ identifier: PHONE, password: "wrong-password-last", ip: "pw-lock" }),
    new RegExp(PASSWORD_LOCKED),
  );
  await assert.rejects(
    () => signInWithPhoneOrEmail({ identifier: PHONE, password: PASSWORD, ip: "pw-lock" }),
    new RegExp(PASSWORD_LOCKED),
  );
});

test("a code sign-in cannot change the password, phone, or national ID", async (t) => {
  if (!envReady()) {
    t.skip("local Supabase keys are required");
    return;
  }
  const db = service();
  await clearSignInLimits(db);
  const issued = await requestPatientSignInCode({ phone: PHONE, ip: "guard", device: "device-guard" });
  const guardCode = issued.code ?? "";
  assert.match(guardCode, /^\d{6}$/);
  const session = await verifyPatientSignInCode({ phone: PHONE, code: guardCode });
  const user = createClient(process.env["SUPABASE_URL"] || "", process.env["VITE_SUPABASE_ANON_KEY"] || process.env["SUPABASE_ANON_KEY"] || "", {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const established = await user.auth.setSession({ access_token: session.accessToken, refresh_token: session.refreshToken });
  assert.equal(established.error, null);

  const passwordChange = await user.auth.updateUser({ password: "another-password" });
  assert.ok(passwordChange.error, "GoTrue must not change the password without the current password");

  const rpcChange = await user.rpc("change_my_password", { p_current: "not-the-password", p_new: "another-password" });
  assert.ok(rpcChange.error);

  const phoneChange = await user.from("patients").update({ phone: "+254700000000" }).eq("phone", PHONE).select("phone");
  assert.equal(phoneChange.data?.length ?? 0, 0);
  const { data: still } = await db.from("patients").select("phone").eq("id", "20000000-0000-0000-0000-000000000001").single();
  assert.equal(still?.phone, PHONE);

  const idChange = await user.from("patient_identity_verifications").update({ national_id_hash: "forged" }).eq("patient_id", "20000000-0000-0000-0000-000000000001");
  assert.ok(idChange.error);
});
