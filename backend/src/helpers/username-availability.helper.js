    import mongoose from "mongoose";
import userModel from "../models/user.model.js";

export const MAX_USERNAME_LENGTH = 100;
const DEFAULT_MAX_SUGGESTIONS = 4;

export function normalizeUsername(value) {
    return String(value ?? "").trim();
}

function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function clampCandidate(stem, suffix) {
    const cleanSuffix = String(suffix || "");
    const maxStem = Math.max(1, MAX_USERNAME_LENGTH - cleanSuffix.length);
    const trimmedStem = stem.slice(0, maxStem).trimEnd();
    return `${trimmedStem || stem.slice(0, maxStem)}${cleanSuffix}`.trim();
}

export function buildUsernameCandidates(baseUsername) {
    const clean = normalizeUsername(baseUsername);
    if (!clean) return [];

    const hasSpaces = /\s/.test(clean);
    const joiner = hasSpaces ? " " : "";
    const underscoreStem = clean.replace(/\s+/g, "_");
    const year = new Date().getFullYear();

    const numbered = /^(.+?)([_-]?\s*)(\d+)$/.exec(clean);
    const list = [];

    if (numbered && Number(numbered[3]) < 9999) {
        const [, stem, sep, digits] = numbered;
        const nextNum = Number(digits);
        for (let offset = 1; offset <= 5; offset++) {
            list.push(clampCandidate(stem, `${sep}${nextNum + offset}`));
        }
    }

    for (const n of [1, 2, 3, 4, 5, 6, 7]) {
        list.push(clampCandidate(clean, `${joiner}${n}`));
    }
    for (const n of [1, 2, 3]) {
        list.push(clampCandidate(underscoreStem, `_${n}`));
    }
    list.push(clampCandidate(clean, `${joiner}01`));
    list.push(clampCandidate(clean, `${joiner}${year}`));

    const baseLower = clean.toLowerCase();
    const seen = new Set([baseLower]);
    const unique = [];
    for (const item of list) {
        const key = item.toLowerCase();
        if (!item || item.length > MAX_USERNAME_LENGTH || seen.has(key)) continue;
        seen.add(key);
        unique.push(item);
    }
    return unique;
}

function buildRandomCandidates(baseUsername, seen, count = 8) {
    const clean = normalizeUsername(baseUsername);
    if (!clean) return [];
    const joiner = /\s/.test(clean) ? " " : "_";
    const batch = [];
    for (let i = 0; i < count * 3 && batch.length < count; i++) {
        const code = String(Math.floor(100 + Math.random() * 900));
        const candidate = clampCandidate(clean, `${joiner}${code}`);
        const key = candidate.toLowerCase();
        if (!seen.has(key) && candidate.length <= MAX_USERNAME_LENGTH) {
            seen.add(key);
            batch.push(candidate);
        }
    }
    return batch;
}

async function filterAvailableCandidates(candidates, excludeId) {
    if (!candidates.length) return [];
    const lowers = candidates.map((item) => item.toLowerCase());
    const regex = new RegExp(`^(?:${candidates.map(escapeRegExp).join("|")})$`, "i");
    const filter = {
        $or: [
            { usernameLower: { $in: lowers } },
            { username: { $regex: regex } },
        ],
    };
    if (excludeId && mongoose.isValidObjectId(excludeId)) {
        filter._id = { $ne: excludeId };
    }
    const existing = await userModel.find(filter).select("username usernameLower").lean();
    const taken = new Set(
        existing.map((doc) => String(doc.usernameLower || doc.username || "").trim().toLowerCase()).filter(Boolean)
    );
    return candidates.filter((candidate) => !taken.has(candidate.toLowerCase()));
}

export async function isUsernameTaken(rawUsername, { excludeId } = {}) {
    const clean = normalizeUsername(rawUsername);
    if (!clean) return false;
    const filter = {
        $or: [
            { usernameLower: clean.toLowerCase() },
            { username: { $regex: `^${escapeRegExp(clean)}$`, $options: "i" } },
        ],
    };
    if (excludeId && mongoose.isValidObjectId(excludeId)) {
        filter._id = { $ne: excludeId };
    }
    return Boolean(await userModel.exists(filter));
}

export async function suggestAvailableUsernames(
    rawUsername,
    { excludeId, maxSuggestions = DEFAULT_MAX_SUGGESTIONS } = {}
) {
    const clean = normalizeUsername(rawUsername);
    if (!clean) return [];

    const primary = buildUsernameCandidates(clean);
    const available = await filterAvailableCandidates(primary, excludeId);
    if (available.length >= maxSuggestions) {
        return available.slice(0, maxSuggestions);
    }

    const seen = new Set([clean.toLowerCase(), ...primary.map((item) => item.toLowerCase())]);
    const fallback = buildRandomCandidates(clean, seen, 8);
    const more = await filterAvailableCandidates(fallback, excludeId);
    return [...available, ...more].slice(0, maxSuggestions);
}

export async function checkUsernameAvailability(
    rawUsername,
    { excludeId, maxSuggestions = DEFAULT_MAX_SUGGESTIONS } = {}
) {
    const username = normalizeUsername(rawUsername);
    if (!username) {
        return {
            valid: false,
            available: false,
            username: "",
            message: "Username is required.",
            suggestions: [],
        };
    }
    if (username.length > MAX_USERNAME_LENGTH) {
        return {
            valid: false,
            available: false,
            username,
            message: `Username must be at most ${MAX_USERNAME_LENGTH} characters.`,
            suggestions: [],
        };
    }

    const taken = await isUsernameTaken(username, { excludeId });
    if (!taken) {
        return {
            valid: true,
            available: true,
            username,
            message: "",
            suggestions: [],
        };
    }

    const suggestions = await suggestAvailableUsernames(username, { excludeId, maxSuggestions });
    return {
        valid: true,
        available: false,
        username,
        message: `Username "${username}" is already taken.`,
        suggestions,
    };
}
