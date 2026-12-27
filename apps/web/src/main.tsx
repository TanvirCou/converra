import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import App from "./App";
import { ErrorBoundary } from "./components/error-boundary";
import { TooltipProvider } from "./components/ui";
import {
  AuthProvider,
  KeyboardShortcutsProvider,
  ThemeProvider,
  WorkspaceProvider,
} from "./contexts";
import { NotificationProvider } from "./contexts/NotificationProvider";
import { RealtimeProvider } from "./contexts/RealtimeProvider";
import "./index.css";
import { installChunkLoadRecovery } from "./lib/chunk-load-recovery";
import { IS_DEMO } from "./lib/demo";

// Initialize i18n
import "./lib/i18n";

installChunkLoadRecovery();

// Compared in place, so that the normal build leaves the demo out.
if (import.meta.env.MODE === "demo") {
  const { installDemo } = await import("./demo");
  installDemo();
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5,
      retry: 1,
    },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ErrorBoundary>
          <AuthProvider>
            <WorkspaceProvider>
              <ThemeProvider>
                <RealtimeProvider autoConnect={!IS_DEMO}>
                  <NotificationProvider>
                    <KeyboardShortcutsProvider>
                      <TooltipProvider>
                        <App />
                      </TooltipProvider>
                    </KeyboardShortcutsProvider>
                  </NotificationProvider>
                </RealtimeProvider>
              </ThemeProvider>
            </WorkspaceProvider>
          </AuthProvider>
        </ErrorBoundary>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
