import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "./index.css";
import "./features/dashboard/components/dashboard.css";
import App from "./App.jsx";
import { initializeTheme } from "./features/branding/context/theme-context";
import { initializeSessionState } from "./api/sessionToken";

initializeTheme();
initializeSessionState();

// Keep failed imports rejected so React receives the original error.
const reloadKey = `chunk_preload_reload:${import.meta.url}`;
window.addEventListener("vite:preloadError", () => {
    try {
        if (sessionStorage.getItem(reloadKey)) return;
        sessionStorage.setItem(reloadKey, "1");
    } catch {
        return;
    }
    window.location.reload();
});

const queryClient = new QueryClient({
    defaultOptions: {
        queries: {
            staleTime: 15_000,
            gcTime: 10 * 60 * 1000,
            retry: 1,
            refetchOnWindowFocus: false,
        },
    },
});

createRoot(document.getElementById("root")).render(
    <StrictMode>
        <QueryClientProvider client={queryClient}>
            <App />
        </QueryClientProvider>
    </StrictMode>
);
