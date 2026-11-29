import { FormEvent, useEffect, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { AlertCircle, ArrowRight, Check, Eye, EyeOff, Lock, Mail, Phone, User } from "lucide-react";
import { useAuth, portalFor } from "../../stores/auth";
import AuthLayout, { field, label } from "./AuthLayout";

const isUaeMobile = (v: string) => /^(\+971|00971|971|0)?5\d{8}$/.test(v.replace(/[\s()-]/g, ""));
const RULES: [string, (p: string) => boolean][] = [["10+ characters", (p) => p.length >= 10], ["A letter", (p) => /[A-Za-z]/.test(p)], ["A digit", (p) => /\d/.test(p)]];
const icon = "absolute left-4 top-1/2 -translate-y-1/2 text-muted";

export default function Signup() {
  const { register, user } = useAuth(); const go = useNavigate();
  const [f, setF] = useState({ name: "", email: "", phone: "", password: "", confirm: "", consent: false });
  const [show, setShow] = useState(false); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false); const [ok, setOk] = useState(false);
  useEffect(() => { document.title = "Create account · MetaWealth Capital"; }, []);
  if (user && !ok && !busy) return <Navigate to={portalFor(user.role)} replace />;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault(); setErr("");
    if (f.name.trim().length < 2) return setErr("Enter your full name.");
    if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) return setErr("Enter a valid email address.");
    if (!isUaeMobile(f.phone)) return setErr("Enter a UAE mobile number, for example +971 50 123 4567.");
    if (!RULES.every(([, test]) => test(f.password))) return setErr("Your password needs at least 10 characters, with a letter and a digit.");
    if (f.password !== f.confirm) return setErr("The two passwords do not match.");
    if (!f.consent) return setErr("Please accept the consent statement to continue.");
    setBusy(true);
    try {
      const { confirm: _confirm, ...form } = f;
      await register(form);
      setOk(true); setTimeout(() => go("/client/questionnaire"), 900);
    } catch (x: any) {
      const d = x.response?.data?.error;
      const detail = Object.values(d?.details?.fieldErrors ?? {}).flat()[0] as string | undefined;
      setErr(x.response?.status === 429 ? "Too many attempts. Please try again later." : detail ?? d?.message ?? "Could not create your account. Please try again.");
    } finally { setBusy(false); }
  }

  return (
    <AuthLayout>
      <form onSubmit={submit} noValidate>
        <div className="mw-rise" style={{ animationDelay: ".1s" }}>
          <div className="chip mb-3">Dubai clients only</div>
          <h2 className="font-serif text-4xl text-navy leading-tight">Create your account</h2>
          <p className="text-muted mt-2 text-[15px]">For clients living in Dubai, UAE. You will need a UAE mobile number.</p>
        </div>

        <div className="mt-6 space-y-3 mw-rise" style={{ animationDelay: ".25s" }}>
          <div className="relative"><User size={18} className={icon} aria-hidden /><input id="name" required placeholder=" " value={f.name} onChange={set("name")} autoComplete="name" maxLength={80} className={field} /><label htmlFor="name" className={label}>Full name</label></div>
          <div className="relative"><Mail size={18} className={icon} aria-hidden /><input id="email" type="email" required placeholder=" " value={f.email} onChange={set("email")} autoComplete="email" className={field} /><label htmlFor="email" className={label}>Email address</label></div>
          <div className="relative"><Phone size={18} className={icon} aria-hidden /><input id="phone" type="tel" required placeholder=" " value={f.phone} onChange={set("phone")} autoComplete="tel" maxLength={20} className={field} /><label htmlFor="phone" className={label}>UAE mobile (+971)</label></div>
          <div className="relative"><Lock size={18} className={icon} aria-hidden /><input id="password" type={show ? "text" : "password"} required placeholder=" " value={f.password} onChange={set("password")} autoComplete="new-password" maxLength={72} className={field + " pr-12"} /><label htmlFor="password" className={label}>Password</label>
            <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"} className="absolute right-3 top-1/2 -translate-y-1/2 p-2 rounded-xl text-muted hover:text-navy hover:bg-black/5">{show ? <EyeOff size={18} /> : <Eye size={18} />}</button></div>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 px-1 text-xs" aria-label="Password rules">{RULES.map(([t, test]) => { const met = test(f.password); return <li key={t} className={`flex items-center gap-1 ${met ? "text-success" : "text-muted"}`}><Check size={13} className={met ? "" : "opacity-30"} />{t}<span className="sr-only">{met ? " met" : " not met"}</span></li>; })}</ul>
          <div className="relative"><Lock size={18} className={icon} aria-hidden /><input id="confirm" type={show ? "text" : "password"} required placeholder=" " value={f.confirm} onChange={set("confirm")} autoComplete="new-password" maxLength={72} className={field} /><label htmlFor="confirm" className={label}>Repeat password</label></div>
        </div>

        <label className="mt-4 flex items-start gap-2.5 cursor-pointer select-none text-sm text-muted"><input type="checkbox" checked={f.consent} onChange={(e) => setF((x) => ({ ...x, consent: e.target.checked }))} className="mt-0.5 h-4 w-4 shrink-0 rounded accent-[#1A5876]" />I agree that MetaWealth Capital may store and use my details to prepare my financial plan.</label>

        {err && <div role="alert" className="mt-4 flex items-start gap-2.5 rounded-2xl bg-red-50 border border-red-100 px-4 py-3 text-sm text-danger"><AlertCircle size={17} className="mt-0.5 shrink-0" />{err}</div>}

        <button disabled={busy || ok} className={`mw-shine relative overflow-hidden mt-5 w-full rounded-2xl py-3.5 text-[15px] font-semibold text-white shadow-[0_18px_30px_-12px_rgba(26,88,118,.7)] transition-all hover:-translate-y-0.5 active:translate-y-0 disabled:opacity-90 ${ok ? "bg-success" : "bg-navy hover:bg-navy-deep"}`}>
          <span className="relative z-10 inline-flex items-center justify-center gap-2.5">
            {ok ? <><Check size={18} /> Account created. Opening your questionnaire…</> : busy ? <><span className="h-4 w-4 rounded-full border-2 border-white/40 border-t-white animate-spin" /> Creating account…</> : <>Create account <ArrowRight size={18} /></>}
          </span>
        </button>

        <p className="mt-5 text-center text-sm text-muted">Already have an account? <Link to="/login" className="text-navy font-semibold hover:underline">Sign in</Link></p>
        <p className="mt-5 text-center text-[11px] text-muted">© MetaWealth Capital</p>
      </form>
    </AuthLayout>
  );
}
