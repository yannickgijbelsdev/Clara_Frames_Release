import { motion } from "framer-motion";

// Same buttons as Clara: text only, one filled button per screen. `icon` is
// only drawn when the button has no label.
export function PrimaryButton({ children, onClick, icon: Icon, className = "", disabled, ...props }) {
  return (
    <motion.button whileHover={disabled ? undefined : { scale: 1.02 }} whileTap={disabled ? undefined : { scale: 0.97 }}
      onClick={onClick} disabled={disabled} {...props}
      className={`inline-flex items-center gap-2 h-10 px-4 shrink-0 whitespace-nowrap bg-[#7380b6] hover:bg-[#5f6ca3] text-white text-sm font-medium rounded-full transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${className}`}>
      {Icon && !children && <Icon className="h-4 w-4" />}{children}
    </motion.button>
  );
}

export function SecondaryButton({ children, onClick, icon: Icon, className = "", ...props }) {
  return (
    <button onClick={onClick} {...props}
      className={`inline-flex items-center gap-2 h-10 px-4 shrink-0 whitespace-nowrap text-sm font-medium bg-white border border-black/[0.08] rounded-full text-zinc-700 hover:text-zinc-900 hover:bg-zinc-50 transition-[background-color,color,transform] active:scale-[0.98] disabled:opacity-60 ${className}`}>
      {Icon && !children && <Icon className="h-4 w-4" />}{children}
    </button>
  );
}
