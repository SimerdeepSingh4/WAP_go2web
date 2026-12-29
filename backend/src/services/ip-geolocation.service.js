import { isIP } from "node:net";

const cache = new Map();
const pending = new Map();
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 2500;

function isPublicIp(ip) {
    const version = isIP(ip);
    if (version === 4) {
        const octets = ip.split(".").map(Number);
        const [a, b, c] = octets;
        if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
        if (a === 100 && b >= 64 && b <= 127) return false;
        if (a === 169 && b === 254) return false;
        if (a === 172 && b >= 16 && b <= 31) return false;
        if (a === 192 && b === 168) return false;
        if (a === 192 && b === 0 && c === 2) return false;
        if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return false;
        if (a === 203 && b === 0 && c === 113) return false;
        return true;
    }
    if (version === 6) {
        const normalized = ip.toLowerCase();
        return normalized !== "::" && normalized !== "::1"
            && !normalized.startsWith("fc") && !normalized.startsWith("fd")
            && !/^fe[89ab]/.test(normalized) && !normalized.startsWith("2001:db8:");
    }
    return false;
}

export async function lookupIpLocation(ip) {
    if (typeof ip !== "string" || !isPublicIp(ip)) return null;

    const cached = cache.get(ip);
    if (cached && cached.expiresAt > Date.now()) return cached.location;
    if (pending.has(ip)) return pending.get(ip);

    const lookup = fetchIpLocation(ip);
    pending.set(ip, lookup);
    try {
        return await lookup;
    } finally {
        pending.delete(ip);
    }
}

async function fetchIpLocation(ip) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
        const response = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`, {
            headers: { accept: "application/json" },
            signal: controller.signal,
        });
        if (!response.ok) return null;
        const result = await response.json();
        if (!result?.success) return null;
        const location = [result.city, result.region, result.country]
            .filter((part) => typeof part === "string" && part.trim())
            .join(", ") || null;
        if (location) cache.set(ip, { location, expiresAt: Date.now() + CACHE_TTL_MS });
        return location;
    } catch {
        return null;
    } finally {
        clearTimeout(timeout);
    }
}
