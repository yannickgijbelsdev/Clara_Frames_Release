export function Logo({ className = "" }) {
  return <img src="/clara-mark.png" alt="" draggable="false" className={`h-7 w-auto object-contain ${className}`} />;
}

/** Mark, thin line and name, the same lockup as Clara. */
export function LogoLockup({ className = "" }) {
  return (
    <span className={`flex items-center gap-3 ${className}`}>
      <Logo />
      <span className="h-6 w-px bg-zinc-200" />
      <span className="font-display font-bold text-zinc-900 text-[18px] sm:text-[20px] leading-none whitespace-nowrap tracking-tight">Clara Frames</span>
    </span>
  );
}
