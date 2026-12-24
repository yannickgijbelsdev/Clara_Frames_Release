import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "@/index.css";
import "@/styles/theme-dark.css";
import "@/styles/notifications.css";
import App from "@/App";
import { startThemeClock } from "@/lib/theme";

// Public forms (/f/…) are seen by viewers and always stay light.
if (!window.location.pathname.startsWith("/f/")) startThemeClock();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      refetchOnWindowFocus: false,
    },
  },
});

const root = ReactDOM.createRoot(document.getElementById("root"));
root.render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </React.StrictMode>,
);
