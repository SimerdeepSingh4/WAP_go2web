import { brandColors } from "../../../../../shared/brandingColors.js";
import { useEffect, useCallback, useMemo } from "react";
import { resolveBranding } from "../services/branding.api.js";
import { applyBrandingToDOM } from "../lib/themeHelper";
import { useAuthContext } from "@/features/auth/context/auth.context.jsx";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BrandingContext, DEFAULT_BRANDING } from "./branding-context";

export function BrandingProvider({ children }) {
    const queryClient = useQueryClient();
    const auth = useAuthContext();
    const user = auth?.user;

    const detectSubdomain = useCallback(() => {
        if (typeof window === "undefined") return null;

        // Check for test/preview override query parameter e.g. "?brand=acme"
        const params = new URLSearchParams(window.location.search);
        const queryBrand = params.get("brand");
        if (queryBrand) return queryBrand.trim().toLowerCase();

        // Check window.location.hostname
        const host = window.location.hostname.toLowerCase();
        if (host === "localhost" || host === "127.0.0.1") return null;

        const parts = host.split(".");
        // e.g. "acme.localhost" -> length 2 and ends with localhost
        if (parts.length === 2 && parts[1] === "localhost") {
            return parts[0];
        }

        // e.g. "acme.panel.ddsoftware.in" or "acme.ddsoftware.in"
        if (parts.length >= 3) {
            const sub = parts[0];
            if (sub && !["www", "api", "admin", "panel"].includes(sub)) {
                return sub;
            }
        }

        return null;
    }, []);

    const subdomain = detectSubdomain();
    const currentHost = typeof window !== "undefined" ? window.location.hostname.toLowerCase() : "";
    const brandingCacheKey = `branding-cache:${currentHost}:${subdomain || ""}`;
    const cachedBranding = useMemo(() => {
        if (typeof sessionStorage === "undefined") return null;
        try {
            const raw = sessionStorage.getItem(brandingCacheKey);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed.updatedAt === "number") return parsed;
        } catch { /* Browser storage can be unavailable. */ }
        return null;
    }, [brandingCacheKey]);

    const { data: subdomainBranding = null, isPending, refetch } = useQuery({
        queryKey: ["subdomain-branding", subdomain, currentHost],
        queryFn: async () => {
            try {
                const resolved = (await resolveBranding({ subdomain, host: window.location.hostname })) || null;
                try {
                    sessionStorage.setItem(brandingCacheKey, JSON.stringify({ data: resolved, updatedAt: Date.now() }));
                } catch { /* Browser storage can be unavailable. */ }
                return resolved;
            } catch (err) {
                console.warn("Could not resolve subdomain branding:", err);
                return null;
            }
        },
        initialData: cachedBranding ? cachedBranding.data : undefined,
        initialDataUpdatedAt: cachedBranding?.updatedAt,
        retry: false,
        staleTime: 60_000,
        refetchOnWindowFocus: false,
    });
    const isLoading = isPending;
    const fetchBranding = useCallback(async () => { await refetch(); }, [refetch]);

    // Compute effective branding:
    // Priority:
    // 1. If Super Admin: use their platform settings.
    // 2. If logged in Reseller with active white-label: use their own white-label.
    // 3. If logged in User with reseller white-label: use their reseller's white-label.
    // 4. If visitor on a resolved subdomain: use subdomain branding.
    // 5. Otherwise: default platform branding.
    const effectiveBranding = useMemo(() => {
        if (user?.role === "Super Admin") {
            const wl = user.whiteLabel || {};
            const colors = brandColors(wl);
            const hasBrand = Boolean(wl.brandName || wl.logoUrl || Object.values(colors).some(Boolean));
            if (hasBrand || wl.isActive) {
                return {
                    isWhiteLabeled: hasBrand,
                    subdomain: wl.subdomain || "",
                    brandName: wl.brandName || DEFAULT_BRANDING.brandName,
                    logoUrl: wl.logoUrl || DEFAULT_BRANDING.logoUrl,
                    ...colors,
                };
            }
            return subdomainBranding || DEFAULT_BRANDING;
        }

        if (user?.whiteLabel?.isActive) {
            return {
                isWhiteLabeled: true,
                subdomain: user.whiteLabel.subdomain || "",
                brandName: user.whiteLabel.brandName || DEFAULT_BRANDING.brandName,
                logoUrl: user.whiteLabel.logoUrl || DEFAULT_BRANDING.logoUrl,
                ...brandColors(user.whiteLabel),
            };
        }

        if (subdomainBranding && subdomainBranding.isWhiteLabeled) {
            return subdomainBranding;
        }

        return DEFAULT_BRANDING;
    }, [user, subdomainBranding]);

    // Apply colors, favicon, title whenever effective branding changes
    useEffect(() => {
        applyBrandingToDOM(effectiveBranding);
    }, [effectiveBranding]);

    const setCustomBranding = useCallback((newBranding) => {
        try { sessionStorage.removeItem(brandingCacheKey); } catch { /* ignore */ }
        // Keep authenticated branding in sync; it has priority over subdomain data.
        if (["Reseller", "Super Admin"].includes(user?.role)) {
            queryClient.setQueryData(["authUser"], current => current ? {
                ...current,
                whiteLabel: { ...current.whiteLabel, ...newBranding, isActive: true },
            } : current);
        }
        queryClient.invalidateQueries({ queryKey: ["subdomain-branding"] });
    }, [queryClient, user?.role, brandingCacheKey]);

    const value = useMemo(
        () => ({
            branding: effectiveBranding,
            isWhiteLabeled: Boolean(effectiveBranding?.isWhiteLabeled),
            isLoading,
            refreshBranding: fetchBranding,
            setCustomBranding,
        }),
        [effectiveBranding, isLoading, fetchBranding, setCustomBranding]
    );

    return <BrandingContext.Provider value={value}>{children}</BrandingContext.Provider>;
}

