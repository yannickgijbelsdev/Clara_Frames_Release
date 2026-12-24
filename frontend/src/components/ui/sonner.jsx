import { Toaster as Sonner, toast } from "sonner";
import { CircleAlert, CircleCheck, Info, LoaderCircle, TriangleAlert } from "lucide-react";
import { useTheme } from "@/lib/theme";

const icon = (Icon, tone, spin) => (
  <span className={`clara-toast-icon clara-toast-icon--${tone}`}><Icon size={18} strokeWidth={1.8} className={spin ? "animate-spin" : undefined} /></span>
);

// Same toasts as Clara; the look is in styles/notifications.css.
const Toaster = (props) => {
  const [theme] = useTheme();
  return (
    <Sonner theme={theme} position="top-center" offset={20} gap={10} visibleToasts={4} closeButton
      icons={{
        success: icon(CircleCheck, "success"),
        error: icon(CircleAlert, "error"),
        warning: icon(TriangleAlert, "warning"),
        info: icon(Info, "info"),
        loading: icon(LoaderCircle, "info", true),
      }}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast: "clara-toast", title: "clara-toast-title", description: "clara-toast-desc", content: "clara-toast-content",
          icon: "clara-toast-iconslot", actionButton: "clara-toast-action", cancelButton: "clara-toast-cancel", closeButton: "clara-toast-close",
        },
      }}
      {...props} />
  );
};

export { Toaster, toast };
