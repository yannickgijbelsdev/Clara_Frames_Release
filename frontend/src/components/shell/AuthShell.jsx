import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Loader2 } from "lucide-react";
import { Logo, LogoLockup } from "@/components/Logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

// Lines that rotate on the brand panel next to the form.
const HIGHLIGHTS = [
  { title: "Overlays, live.", text: "Design on a 16:9 canvas and see every change in vMix right away." },
  { title: "Flows on time.", text: "Overlays that start on the clock, on a new song or after each other." },
  { title: "Your data on screen.", text: "Now playing, weather, a clock or your own API in any overlay." },
  { title: "The audience joins in.", text: "Requests and messages from your forms, straight into the show." },
];

export const fieldClass = "h-12 rounded-2xl text-[15px]";

export const swap = {
  initial: { opacity: 0, y: 14, filter: "blur(4px)" },
  animate: { opacity: 1, y: 0, filter: "blur(0px)", transition: { duration: 0.35, ease: [0.22, 1, 0.36, 1] } },
  exit: { opacity: 0, y: -10, filter: "blur(4px)", transition: { duration: 0.2 } },
};

/** Sign-in and registration: brand panel on the left, form on the right. */
export function AuthShell({ children }) {
  const [highlight, setHighlight] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setHighlight((i) => (i + 1) % HIGHLIGHTS.length), 4200);
    return () => clearInterval(id);
  }, []);
  const current = HIGHLIGHTS[highlight];

  return (
    <div className="min-h-screen clara-canvas-bg flex items-stretch p-3 sm:p-4" data-testid="login-page">
      <div className="w-full grid lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] gap-3 sm:gap-4">
        <div className="relative hidden lg:flex flex-col justify-between overflow-hidden rounded-[32px] clara-aurora p-10 xl:p-14">
          <div className="flex items-center gap-3" data-testid="login-logo-wrapper">
            <Logo />
            <span className="h-6 w-px bg-zinc-900/15" />
            <span className="font-display text-lg font-bold text-zinc-900 tracking-tight">Clara Frames</span>
          </div>
          <div className="relative z-10 max-w-md">
            <div className="min-h-[190px] flex flex-col justify-end">
              <AnimatePresence mode="wait">
                <motion.div key={highlight} {...swap}>
                  <p className="font-display text-[44px] xl:text-[52px] leading-[1.02] font-semibold tracking-[-0.03em] text-zinc-900">{current.title}</p>
                  <p className="mt-4 text-[17px] text-zinc-600 leading-relaxed">{current.text}</p>
                </motion.div>
              </AnimatePresence>
            </div>
            <div className="mt-8 flex gap-1.5">
              {HIGHLIGHTS.map((h, i) => (
                <button key={h.title} type="button" onClick={() => setHighlight(i)} aria-label={`Show highlight ${i + 1}`}
                  className={`h-1.5 rounded-full transition-all duration-500 ${i === highlight ? "w-8 bg-brand-500" : "w-1.5 bg-brand-500/30 hover:bg-brand-500/60"}`} />
              ))}
            </div>
          </div>
          <p className="text-[12px] text-zinc-500">© {new Date().getFullYear()} Koodh</p>
          <span aria-hidden="true" className="absolute -right-24 -bottom-24 w-[420px] h-[420px] rounded-full border border-white/50" />
          <span aria-hidden="true" className="absolute -right-6 -bottom-6 w-[260px] h-[260px] rounded-full border border-white/60" />
        </div>

        <div className="flex items-center justify-center rounded-[32px] bg-white px-6 py-12 sm:px-12" data-testid="login-card">
          <div className="w-full max-w-[380px]">
            <LogoLockup className="lg:hidden mb-10" />
            <AnimatePresence mode="wait" initial={false}>{children}</AnimatePresence>
          </div>
        </div>
      </div>
    </div>
  );
}

export function AuthTitle({ children, text }) {
  return (
    <div className="mb-9">
      <h1 className="font-display text-[34px] leading-tight font-semibold tracking-[-0.02em] text-zinc-900">{children}</h1>
      <p className="text-zinc-500 mt-1.5 text-[15px]">{text}</p>
    </div>
  );
}

export function AuthField({ id, label, ...props }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className="text-zinc-700 text-sm font-medium">{label}</Label>
      <Input id={id} required className={fieldClass} {...props} />
    </div>
  );
}

export function AuthSubmit({ loading, children, ...props }) {
  return (
    <Button type="submit" disabled={loading} className="w-full h-12 text-[15px]" {...props}>
      {loading && <Loader2 className="animate-spin" />}{children}
    </Button>
  );
}

/** QR code and secret to add this account to an authenticator app. */
export function TotpSetup({ qr, secret }) {
  return (
    <>
      <img src={qr} alt="QR code for your authenticator app" className="mx-auto h-44 w-44 rounded-2xl border border-zinc-200 bg-white" />
      <p className="text-xs text-zinc-500 text-center font-mono break-all">{secret}</p>
    </>
  );
}

export function CodeInput({ value, onChange }) {
  return (
    <Input data-testid="mfa-code" aria-label="6-digit code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required autoFocus
      value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, ""))} placeholder="000000"
      className={`${fieldClass} text-center text-2xl md:text-2xl tracking-[0.5em] font-mono`} />
  );
}
