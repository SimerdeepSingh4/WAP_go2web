import { useCallback, useEffect, useRef, useState } from "react";
import { checkUsernameAvailability } from "../services/users.api.js";

const DEBOUNCE_MS = 300;
const MAX_USERNAME_LENGTH = 100;

export function useUsernameAvailability({ enabled, username, excludeId, initialUsername = "" }) {
  const [resolution, setResolution] = useState(null);
  const skipValueRef = useRef("");
  const abortRef = useRef(null);

  const trimmed = String(username ?? "").trim();
  const trimmedLower = trimmed.toLowerCase();
  const initialTrimmed = String(initialUsername ?? "").trim();
  const isUnchanged = Boolean(
    excludeId && initialTrimmed && trimmedLower === initialTrimmed.toLowerCase()
  );
  const shouldCheck = Boolean(enabled && trimmed && !isUnchanged && trimmed.length <= MAX_USERNAME_LENGTH);

  useEffect(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }

    if (!shouldCheck) {
      skipValueRef.current = "";
      return undefined;
    }

    if (skipValueRef.current && skipValueRef.current === trimmedLower) {
      return undefined;
    }
    skipValueRef.current = "";

    const controller = new AbortController();
    abortRef.current = controller;

    const timer = window.setTimeout(async () => {
      try {
        const res = await checkUsernameAvailability(trimmed, { excludeId, signal: controller.signal });
        if (controller.signal.aborted) return;
        setResolution({
          targetLower: trimmedLower,
          status: res.available ? "available" : "taken",
          checkedValue: res.username || trimmed,
          message: res.message || "",
          suggestions: Array.isArray(res.suggestions) ? res.suggestions : [],
        });
      } catch (err) {
        if (controller.signal.aborted || err?.name === "CanceledError" || err?.code === "ERR_CANCELED") return;
        setResolution({
          targetLower: trimmedLower,
          status: "idle",
          checkedValue: "",
          message: "",
          suggestions: [],
        });
      }
    }, DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [shouldCheck, trimmed, trimmedLower, excludeId]);

  const selectSuggestion = useCallback((suggestion) => {
    const clean = String(suggestion ?? "").trim();
    if (!clean) return;
    skipValueRef.current = clean.toLowerCase();
    setResolution({
      targetLower: clean.toLowerCase(),
      status: "available",
      checkedValue: clean,
      message: "",
      suggestions: [],
    });
  }, []);

  const applyServerConflict = useCallback((error, rawValue) => {
    const payload = error?.response?.data;
    const target = String(rawValue ?? trimmed).trim();
    const suggestions = Array.isArray(payload?.suggestions) ? payload.suggestions : [];
    const message = payload?.message || error?.message || `Username "${target}" is already taken.`;
    setResolution({
      targetLower: target.toLowerCase(),
      status: "taken",
      checkedValue: target,
      message,
      suggestions,
    });
    return { message, suggestions };
  }, [trimmed]);

  const verifyNow = useCallback(async (rawValue) => {
    const candidate = String(rawValue ?? "").trim();
    const candidateLower = candidate.toLowerCase();
    if (!enabled || !candidate || (excludeId && initialTrimmed && candidateLower === initialTrimmed.toLowerCase())) {
      return { available: true, message: "", suggestions: [] };
    }
    if (candidate.length > MAX_USERNAME_LENGTH) {
      const msg = `Use at most ${MAX_USERNAME_LENGTH} characters.`;
      return { available: false, message: msg, suggestions: [] };
    }
    if (
      resolution &&
      resolution.targetLower === candidateLower &&
      (resolution.status === "available" || resolution.status === "taken")
    ) {
      return {
        available: resolution.status === "available",
        message: resolution.message,
        suggestions: resolution.suggestions,
      };
    }

    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await checkUsernameAvailability(candidate, { excludeId, signal: controller.signal });
      const next = {
        targetLower: candidateLower,
        status: res.available ? "available" : "taken",
        checkedValue: res.username || candidate,
        message: res.message || "",
        suggestions: Array.isArray(res.suggestions) ? res.suggestions : [],
      };
      setResolution(next);
      return { available: Boolean(res.available), message: next.message, suggestions: next.suggestions };
    } catch (err) {
      if (err?.response?.data?.code === "USERNAME_TAKEN") {
        const conflict = applyServerConflict(err, candidate);
        return { available: false, ...conflict };
      }
      return { available: true, message: "", suggestions: [] };
    }
  }, [enabled, excludeId, initialTrimmed, resolution, applyServerConflict]);

  let derived;
  if (!enabled || !trimmed || isUnchanged) {
    derived = { status: "idle", checkedValue: "", message: "", suggestions: [] };
  } else if (trimmed.length > MAX_USERNAME_LENGTH) {
    derived = {
      status: "invalid",
      checkedValue: trimmed,
      message: `Use at most ${MAX_USERNAME_LENGTH} characters.`,
      suggestions: [],
    };
  } else if (resolution && resolution.targetLower === trimmedLower) {
    derived = {
      status: resolution.status,
      checkedValue: resolution.checkedValue,
      message: resolution.message,
      suggestions: resolution.suggestions,
    };
  } else {
    derived = { status: "checking", checkedValue: "", message: "", suggestions: [] };
  }

  return {
    ...derived,
    isTaken: derived.status === "taken",
    selectSuggestion,
    applyServerConflict,
    verifyNow,
  };
}
