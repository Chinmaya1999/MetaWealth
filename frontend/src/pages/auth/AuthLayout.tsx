import { ReactNode } from "react";
import LoginHero from "./LoginHero";

export const field = "peer w-full rounded-2xl bg-white border border-[#E4E0D6] pl-12 pr-4 pt-6 pb-2.5 text-[15px] outline-none shadow-[inset_0_1px_2px_rgba(26,88,118,.05)] transition focus:border-gold focus:ring-4 focus:ring-gold/20";
export const label = "pointer-events-none absolute left-12 top-4 text-sm text-muted transition-all peer-focus:top-2 peer-focus:text-[11px] peer-focus:text-gold peer-[:not(:placeholder-shown)]:top-2 peer-[:not(:placeholder-shown)]:text-[11px]";

/** Split screen used by sign in and sign up: scene on the left, form on the right. The right side scrolls on its own when the form is taller than the window. */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen md:h-screen md:grid md:grid-cols-[1.35fr_1fr] md:grid-rows-[100%] bg-[#F6F3EC]">
      <div className="relative h-52 md:h-full overflow-hidden"><LoginHero compact={typeof window !== "undefined" && window.innerWidth < 768} />
        <div className="md:hidden absolute inset-0 p-5 text-white"><img src="/logo.png" alt="MetaWealth Capital" className="box-content h-8 w-auto rounded-xl bg-white px-3 py-2 shadow-lg" /></div></div>
      <div className="scroll-soft relative flex min-h-0 overflow-x-hidden md:overflow-y-auto px-6 py-10 md:px-12" style={{ background: "radial-gradient(900px 500px at 100% 0%, rgba(85,184,72,.22), transparent 60%), radial-gradient(700px 500px at 0% 100%, rgba(109,134,185,.16), transparent 60%), #F6F3EC" }}>
        <div className="m-auto w-full max-w-[400px]">{children}</div>
      </div>
    </div>
  );
}
