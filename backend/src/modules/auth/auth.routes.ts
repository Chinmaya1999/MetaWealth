import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import { User } from "../../database/models/User";
import { AuditLog } from "../../database/models/AuditLog";
import { signAccess, newRefresh, verifyRefresh, hashToken } from "../../security/tokens";
import { requireAuth } from "../../middleware/auth";
import { HttpError } from "../../utils/errors";
import { env } from "../../config/env";
import crypto from "node:crypto";
import mongoose from "mongoose";
import { encrypt, decrypt } from "../../security/crypto";
import { newSecret, verifyTotp, otpauthUri } from "../../security/totp";
import { sendMail } from "../../utils/mailer";
import { logger } from "../../utils/logger";
import { Client } from "../../database/models";
import { notify } from "../notifications";

export const authRouter = Router();
const COOKIE = "mwc_rt";
const cookieOpts = { httpOnly: true, secure: env.COOKIE_SECURE ? env.COOKIE_SECURE === "true" : env.NODE_ENV === "production", sameSite: "strict" as const, path: "/api/v1/auth", maxAge: env.REFRESH_TTL_DAYS * 86400_000 };
const limiter = rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: true, legacyHeaders: false });
const MAX_FAILS = 5;

async function issue(user: any, res: any) {
  const rt = newRefresh(String(user._id));
  const keep = (user.refreshTokens ?? []).filter((t: any) => t.expiresAt > new Date()).slice(-4);
  user.refreshTokens = [...keep, { jti: rt.jti, hash: rt.hash, expiresAt: rt.expiresAt }];
  await user.save();
  res.cookie(COOKIE, rt.token, cookieOpts);
  return signAccess({ sub: String(user._id), role: user.role });
}
const publicUser = (u: any) => ({ id: String(u._id), email: u.email, name: u.name, role: u.role, mfa: !!u.totpEnabled });
const pwSchema = z.string().min(10, "At least 10 characters").regex(/[A-Za-z]/, "Include a letter").regex(/\d/, "Include a digit");

authRouter.post("/login", limiter, async (req, res, next) => {
  try {
    const { email, password, code } = z.object({ email: z.string().email(), password: z.string().min(1), code: z.string().optional() }).parse(req.body);
    const user = await User.findOne({ email, isActive: true, deletedAt: null }).select("+passwordHash +refreshTokens +totpSecret");
    const generic = new HttpError(401, "Invalid email or password", "BAD_CREDENTIALS");
    if (!user) { await bcrypt.compare(password, "$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidi"); throw generic; }
    if (user.lockedUntil && user.lockedUntil > new Date()) throw new HttpError(423, "Account temporarily locked. Try again later.", "LOCKED");
    if (!(await bcrypt.compare(password, user.passwordHash))) {
      user.failedLogins += 1;
      if (user.failedLogins >= MAX_FAILS) { user.lockedUntil = new Date(Date.now() + 15 * 60_000); user.failedLogins = 0; }
      await user.save();
      await AuditLog.create({ userId: user._id, action: "auth.login_failed", entity: "User", entityId: String(user._id), requestId: req.id });
      throw generic;
    }
    if (user.totpEnabled) {
      if (!code) return void res.status(200).json({ mfaRequired: true });
      if (!verifyTotp(decrypt(user.totpSecret!), code.replace(/\s/g, ""))) {
        user.failedLogins += 1; if (user.failedLogins >= MAX_FAILS) { user.lockedUntil = new Date(Date.now() + 15 * 60_000); user.failedLogins = 0; } await user.save();
        await AuditLog.create({ userId: user._id, action: "auth.mfa_failed", entity: "User", entityId: String(user._id), requestId: req.id });
        throw new HttpError(401, "Invalid verification code", "BAD_CODE");
      }
    }
    user.failedLogins = 0; user.lockedUntil = undefined;
    const accessToken = await issue(user, res);
    await AuditLog.create({ userId: user._id, action: "auth.login", entity: "User", entityId: String(user._id), requestId: req.id, ip: req.ip });
    res.json({ accessToken, user: publicUser(user) });
  } catch (e) { next(e); }
});

// ---- client self sign-up, open to Dubai (UAE) clients only. Always creates a "client"; staff accounts are only created by an admin.
const registerLimiter = rateLimit({ windowMs: 60 * 60_000, limit: 10, standardHeaders: true, legacyHeaders: false });
const registerSchema = z.object({
  name: z.string().trim().min(2, "Enter your full name").max(80),
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  // a UAE mobile is required; accepted as 05x, 971 5x, +971 5x or 00971 5x and stored as +9715xxxxxxxx
  phone: z.string({ required_error: "Enter your UAE mobile number" }).transform((v) => v.replace(/[\s()-]/g, ""))
    .pipe(z.string().regex(/^(\+971|00971|971|0)?5\d{8}$/, "Enter a UAE mobile number, for example +971 50 123 4567"))
    .transform((v) => "+971" + v.slice(-9)),
  password: pwSchema.refine((p) => Buffer.byteLength(p) <= 72, "Password is too long"), // bcrypt ignores anything past 72 bytes
  consent: z.literal(true, { errorMap: () => ({ message: "Please accept to continue" }) }),
});

/** The active advisor with the fewest clients; an admin takes the client if there is no advisor. */
async function pickAdvisor() {
  for (const roles of [["advisor"], ["admin", "super_admin"]]) {
    const staff = await User.find({ role: mongoose.trusted({ $in: roles }) as any, isActive: true, deletedAt: null }).select("role").sort({ createdAt: 1 });
    if (!staff.length) continue;
    const load = await Promise.all(staff.map((s) => Client.countDocuments({ advisorId: s._id, deletedAt: null })));
    return staff[load.indexOf(Math.min(...load))];
  }
  throw new HttpError(503, "Sign-up is not available right now. Please contact us.", "NO_ADVISOR");
}

authRouter.post("/register", registerLimiter, async (req, res, next) => {
  try {
    const { name, email, phone, password } = registerSchema.parse(req.body);
    const residency = "NRI - UAE"; // set by the server, never taken from the request
    const duplicate = new HttpError(409, "An account with this email already exists. Sign in or reset your password.", "DUPLICATE");
    if (await User.exists({ email })) throw duplicate;
    const advisor = await pickAdvisor();
    const user = await User.create({ email, name, role: "client", passwordHash: await bcrypt.hash(password, 12) }).catch((e) => { throw e?.code === 11000 ? duplicate : e; });
    const client = await Client.create({ userId: user._id, advisorId: advisor._id, name, email, residency, status: "data_gathering", data: { profile: { name, residency, phone } } })
      .catch(async (e) => { await User.deleteOne({ _id: user._id }); throw e; }); // never leave a login without a client record
    await AuditLog.create({ userId: user._id, action: "auth.register", entity: "Client", entityId: String(client._id), after: { consentAcceptedAt: new Date() }, requestId: req.id, ip: req.ip });
    const base = advisor.role === "advisor" ? "/advisor" : "/admin";
    await notify([advisor._id], { kind: "signup", title: `New client signed up: ${name}`, body: `${residency} · ${email}`, link: `${base}/clients/${client._id}` })
      .catch((e) => logger.error({ err: String(e) }, "sign-up notification failed")); // the account exists either way
    const accessToken = await issue(user, res);
    res.status(201).json({ accessToken, user: publicUser(user) });
  } catch (e) { next(e); }
});

// Refresh-token rotation: each token is single-use; reuse revokes every session.
authRouter.post("/refresh", limiter, async (req, res, next) => {
  try {
    const token = req.cookies?.[COOKIE];
    if (!token) return void res.json({ accessToken: null, user: null }); // signed out: a normal answer, not an error
    let payload; try { payload = verifyRefresh(token); } catch { throw new HttpError(401, "Invalid session", "UNAUTHENTICATED"); }
    const user = await User.findById(payload.sub).select("+refreshTokens");
    if (!user || !user.isActive) throw new HttpError(401, "Invalid session", "UNAUTHENTICATED");
    const match = user.refreshTokens.find((t: any) => t.jti === payload.jti && t.hash === hashToken(token));
    if (!match) { user.refreshTokens = [] as any; await user.save(); throw new HttpError(401, "Session revoked", "UNAUTHENTICATED"); }
    user.refreshTokens = user.refreshTokens.filter((t: any) => t.jti !== payload.jti) as any;
    const accessToken = await issue(user, res);
    res.json({ accessToken, user: publicUser(user) });
  } catch (e) { next(e); }
});

authRouter.post("/logout", async (req, res, next) => {
  try {
    const token = req.cookies?.[COOKIE];
    if (token) { try { const p = verifyRefresh(token); await User.updateOne({ _id: p.sub }, { $pull: { refreshTokens: { jti: p.jti } } }); } catch {} }
    res.clearCookie(COOKIE, { path: cookieOpts.path });
    res.status(204).end();
  } catch (e) { next(e); }
});

authRouter.get("/me", requireAuth, async (req, res, next) => {
  try {
    const user = await User.findById(req.auth!.userId);
    if (!user) throw new HttpError(401, "Unknown user", "UNAUTHENTICATED");
    res.json({ user: publicUser(user) });
  } catch (e) { next(e); }
});

// ---- password reset (single-use token, 30 minutes, stored hashed). The response is always the same so accounts cannot be enumerated.
authRouter.post("/forgot-password", limiter, async (req, res, next) => {
  try {
    const { email } = z.object({ email: z.string().email() }).parse(req.body);
    const u = await User.findOne({ email, isActive: true, deletedAt: null });
    if (u) {
      const token = crypto.randomBytes(32).toString("base64url");
      await User.updateOne({ _id: u._id }, { resetTokenHash: hashToken(token), resetExpires: new Date(Date.now() + 30 * 60_000) });
      await sendMail({ to: u.email, subject: "Reset your MetaWealth Capital password", text: `Use this link within 30 minutes:\n${env.WEB_ORIGIN}/reset-password?token=${token}\nIf you did not ask for this, ignore this email.` });
      await AuditLog.create({ userId: u._id, action: "auth.reset_requested", entity: "User", entityId: String(u._id), requestId: req.id });
    }
    res.json({ ok: true, message: "If that email is registered, a reset link has been sent." });
  } catch (e) { next(e); }
});
authRouter.post("/reset-password", limiter, async (req, res, next) => {
  try {
    const { token, password } = z.object({ token: z.string().min(20), password: pwSchema }).parse(req.body);
    const u = await User.findOne({ resetTokenHash: hashToken(token), resetExpires: mongoose.trusted({ $gt: new Date() }) }).select("+resetTokenHash +resetExpires +refreshTokens");
    if (!u) throw new HttpError(400, "This reset link is invalid or has expired", "BAD_TOKEN");
    u.passwordHash = await bcrypt.hash(password, 12); u.resetTokenHash = undefined; u.resetExpires = undefined; u.failedLogins = 0; u.lockedUntil = undefined; u.refreshTokens = [] as any; await u.save();
    await AuditLog.create({ userId: u._id, action: "auth.password_reset", entity: "User", entityId: String(u._id), requestId: req.id });
    res.json({ ok: true });
  } catch (e) { next(e); }
});
authRouter.post("/change-password", requireAuth, limiter, async (req, res, next) => {
  try {
    const { current, password } = z.object({ current: z.string().min(1), password: pwSchema }).parse(req.body);
    const u = await User.findById(req.auth!.userId).select("+passwordHash +refreshTokens"); if (!u || !(await bcrypt.compare(current, u.passwordHash))) throw new HttpError(400, "Current password is incorrect", "BAD_CREDENTIALS");
    u.passwordHash = await bcrypt.hash(password, 12); u.refreshTokens = [] as any; await u.save();
    await AuditLog.create({ userId: u._id, action: "auth.password_changed", entity: "User", entityId: String(u._id), requestId: req.id });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ---- two-factor (authenticator app)
authRouter.post("/mfa/setup", requireAuth, async (req, res, next) => {
  try {
    const u = await User.findById(req.auth!.userId); if (!u) throw new HttpError(401, "Unknown user", "UNAUTHENTICATED");
    if (u.totpEnabled) throw new HttpError(409, "Two-factor is already on", "CONFLICT");
    const secret = newSecret(); await User.updateOne({ _id: u._id }, { totpSecret: encrypt(secret) });
    res.json({ secret, otpauth: otpauthUri(u.email, secret) });
  } catch (e) { next(e); }
});
authRouter.post("/mfa/enable", requireAuth, async (req, res, next) => {
  try {
    const { code } = z.object({ code: z.string().length(6) }).parse(req.body);
    const u = await User.findById(req.auth!.userId).select("+totpSecret"); if (!u?.totpSecret) throw new HttpError(400, "Start setup first", "VALIDATION");
    if (!verifyTotp(decrypt(u.totpSecret), code)) throw new HttpError(400, "That code is not correct", "BAD_CODE");
    u.totpEnabled = true; await u.save(); await AuditLog.create({ userId: u._id, action: "auth.mfa_enabled", entity: "User", entityId: String(u._id), requestId: req.id }); res.json({ ok: true });
  } catch (e) { next(e); }
});
authRouter.post("/mfa/disable", requireAuth, async (req, res, next) => {
  try {
    const { password, code } = z.object({ password: z.string().min(1), code: z.string().length(6) }).parse(req.body);
    const u = await User.findById(req.auth!.userId).select("+passwordHash +totpSecret"); if (!u || !(await bcrypt.compare(password, u.passwordHash))) throw new HttpError(400, "Password is incorrect", "BAD_CREDENTIALS");
    if (!u.totpSecret || !verifyTotp(decrypt(u.totpSecret), code)) throw new HttpError(400, "That code is not correct", "BAD_CODE");
    u.totpEnabled = false; u.totpSecret = undefined; await u.save(); await AuditLog.create({ userId: u._id, action: "auth.mfa_disabled", entity: "User", entityId: String(u._id), requestId: req.id }); res.json({ ok: true });
  } catch (e) { next(e); }
});
