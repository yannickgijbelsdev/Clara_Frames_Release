import { useEffect } from "react";
import { PageHeader } from "@/components/shell/PageHeader";
import LoadingSkeleton from "@/components/shell/LoadingSkeleton";

/**
 * One page inside the shell: title, context line and actions, then content.
 * The menu, top bar and profile button live in shell/Shell.jsx and stay put
 * while you move between pages.
 */
export default function AppLayout({ children, title, subtitle, actions, loading = false }) {
  useEffect(() => {
    document.title = title ? `Clara Frames | ${title}` : "Clara Frames";
  }, [title]);

  if (loading) return <LoadingSkeleton variant="page" />;

  return (
    <>
      {(title || subtitle || actions) && <PageHeader title={title} subtitle={subtitle} actions={actions} />}
      {children}
    </>
  );
}
