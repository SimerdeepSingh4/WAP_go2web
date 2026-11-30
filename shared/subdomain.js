export const PLATFORM_DOMAIN = "panel.ddsoftware.in";

export function cleanSubdomainInput(value) {
    return String(value ?? "")
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, "")
        .replace(/\/.*$/, "")
        .replace(/[^a-z0-9.-]/g, "");
}

export function normalizeSubdomainValue(value) {
    return String(value ?? "")
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, "")
        .replace(/\/+$/, "");
}

export function formatBrandingHost(subdomainOrDomain, platformDomain = PLATFORM_DOMAIN) {
    const clean = normalizeSubdomainValue(subdomainOrDomain);
    if (!clean) return platformDomain;
    return clean.includes(".") ? clean : `${clean}.${platformDomain}`;
}
