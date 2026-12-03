import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeSupabaseError } from "@/lib/api/http";
import { validateFile } from "@/lib/utils";
import { translateAuthError } from "@/modules/auth/auth-errors";
import {
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  strongPasswordSchema,
} from "@/modules/auth/schemas";
import { apiJsonFetch } from "@/modules/shared/service-result";

test("Mensajes UX (Registro): correo ya existente, formato invalido, contrasena por requisito, obligatorios y terminos", () => {
  // 1. Correo ya registrado (Supabase Auth)
  const dupMsg = translateAuthError("User already registered", "register");
  assert.match(dupMsg, /ya tiene una cuenta/i);
  assert.match(dupMsg, /iniciar sesión|recupera tu contraseña/i);

  // 2. Correo con formato incorrecto
  const badEmail = registerSchema.safeParse({
    fullName: "Ana Gomez",
    phone: "3001234567",
    email: "ana-sin-arroba",
    password: "Password1",
    terms: true,
  });
  assert.equal(badEmail.success, false);
  if (!badEmail.success) {
    assert.match(badEmail.error.issues[0].message, /Revisa tu correo/i);
    assert.match(badEmail.error.issues[0].message, /nombre@ejemplo\.com/i);
  }

  // 3. Contrasena que incumple cada requisito
  const shortPwd = strongPasswordSchema.safeParse("Ab1");
  assert.equal(shortPwd.success, false);
  if (!shortPwd.success) assert.match(shortPwd.error.issues[0].message, /8 caracteres/i);

  const noUpper = strongPasswordSchema.safeParse("password1");
  assert.equal(noUpper.success, false);
  if (!noUpper.success) assert.match(noUpper.error.issues[0].message, /mayúscula/i);

  const noLower = strongPasswordSchema.safeParse("PASSWORD1");
  assert.equal(noLower.success, false);
  if (!noLower.success) assert.match(noLower.error.issues[0].message, /minúscula/i);

  const noDigit = strongPasswordSchema.safeParse("PasswordSinNum");
  assert.equal(noDigit.success, false);
  if (!noDigit.success) assert.match(noDigit.error.issues[0].message, /número/i);

  // Contrasenas que no coinciden en restablecimiento
  const mismatch = resetPasswordSchema.safeParse({
    password: "Password1",
    confirmPassword: "Password2",
  });
  assert.equal(mismatch.success, false);
  if (!mismatch.success) {
    assert.match(mismatch.error.issues[0].message, /no coinciden/i);
  }

  // 4. Campos obligatorios sin completar
  const missingFields = registerSchema.safeParse({
    fullName: "",
    phone: "",
    email: "",
    password: "",
    terms: true,
  });
  assert.equal(missingFields.success, false);
  if (!missingFields.success) {
    assert.ok(missingFields.error.issues.every((i) => !/^Requerido$/i.test(i.message)));
    assert.match(missingFields.error.issues[0].message, /nombre completo/i);
  }

  // 5. Terminos y condiciones sin aceptar
  const noTerms = registerSchema.safeParse({
    fullName: "Ana Gomez",
    phone: "3001234567",
    email: "ana@ejemplo.com",
    password: "Password1",
    terms: false,
  });
  assert.equal(noTerms.success, false);
  if (!noTerms.success) {
    assert.match(noTerms.error.issues[0].message, /aceptar los términos y condiciones/i);
  }

  // Login y recuperacion tambien guian claramente
  assert.equal(loginSchema.safeParse({ email: "mal", password: "" }).success, false);
  assert.equal(forgotPasswordSchema.safeParse({ email: "mal" }).success, false);
});

test("Mensajes UX (Auth, sesion, permisos y errores temporales): traduce Supabase Auth y HTTP sin jerga tecnica", async () => {
  // 1. Credenciales incorrectas
  const badCreds = translateAuthError("Invalid login credentials", "login");
  assert.match(badCreds, /correo o la contraseña no son correctos/i);
  assert.doesNotMatch(badCreds, /invalid login credentials/i);

  // 2. Correo sin confirmar
  const unconfirmed = translateAuthError("Email not confirmed", "login");
  assert.match(unconfirmed, /confirmado tu correo/i);

  // 3. Sesion / enlace vencido
  const expiredLink = translateAuthError("Auth session missing!", "password_update");
  assert.match(expiredLink, /enlace de recuperación venció|Solicita uno nuevo/i);

  const expiredSession = translateAuthError("session_not_found", "login");
  assert.match(expiredSession, /sesión venció|iniciar sesión/i);

  // 4. Permisos (PostgreSQL 42501)
  const forbiddenSql = sanitizeSupabaseError(
    { code: "42501", message: "permission denied for table payments" },
    "Error"
  );
  assert.equal(forbiddenSql.status, 403);
  assert.match(forbiddenSql.message, /no está disponible para tu cuenta|permisos/i);
  assert.doesNotMatch(forbiddenSql.message, /permission denied|table payments/i);

  // 5. Errores HTTP (401, 403, 503) y fallo de red en apiJsonFetch
  const prevFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () => new Response("", { status: 401 })) as typeof fetch;
    const res401 = await apiJsonFetch("/api/test");
    assert.equal(res401.ok, false);
    if (!res401.ok) {
      assert.equal(res401.status, 401);
      assert.match(res401.error, /sesión venció|iniciar sesión/i);
    }

    globalThis.fetch = (async () => new Response("", { status: 403 })) as typeof fetch;
    const res403 = await apiJsonFetch("/api/test");
    assert.equal(res403.ok, false);
    if (!res403.ok) {
      assert.match(res403.error, /tipo de cuenta/i);
    }

    globalThis.fetch = (async () => new Response("", { status: 503 })) as typeof fetch;
    const res503 = await apiJsonFetch("/api/test");
    assert.equal(res503.ok, false);
    if (!res503.ok) {
      assert.match(res503.error, /problema temporal/i);
    }

    globalThis.fetch = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    const resNet = await apiJsonFetch("/api/test");
    assert.equal(resNet.ok, false);
    if (!resNet.ok) {
      assert.match(resNet.error, /conexión a internet/i);
      assert.doesNotMatch(resNet.error, /Failed to fetch/i);
    }
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("Mensajes UX (Carga de archivos): comunica limites de tamano y formatos en lenguaje claro", () => {
  const emptyFile = new File([], "vacio.pdf", { type: "application/pdf" });
  const emptyRes = validateFile(emptyFile, 5, ["application/pdf", "image/jpeg"]);
  assert.equal(emptyRes.valid, false);
  assert.match(emptyRes.error || "", /está vacío/i);

  const bigBytes = new Uint8Array(6 * 1024 * 1024);
  const bigFile = new File([bigBytes], "pesado.pdf", { type: "application/pdf" });
  const bigRes = validateFile(bigFile, 5, ["application/pdf", "image/jpeg"]);
  assert.equal(bigRes.valid, false);
  assert.match(bigRes.error || "", /5 MB/i);

  const wrongType = new File(["hola"], "archivo.txt", { type: "text/plain" });
  const typeRes = validateFile(wrongType, 5, ["application/pdf", "image/jpeg", "image/png"]);
  assert.equal(typeRes.valid, false);
  assert.match(typeRes.error || "", /PDF, JPG o PNG/);
  assert.doesNotMatch(typeRes.error || "", /application\/pdf/);
});
