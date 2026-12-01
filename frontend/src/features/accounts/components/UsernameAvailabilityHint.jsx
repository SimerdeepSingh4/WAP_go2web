import { CheckCircle2 } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";

export default function UsernameAvailabilityHint({ check, hasFieldError = false, onSelectSuggestion }) {
  if (!check || check.status === "idle" || check.status === "invalid") return null;

  if (check.status === "checking") {
    return (
      <div className="username-availability-row username-availability-checking" role="status" aria-live="polite" aria-label="Checking username availability">
        <Skeleton className="h-3.5 w-44 rounded-full" />
        <span className="sr-only">Checking username availability…</span>
      </div>
    );
  }

  if (check.status === "available") {
    return (
      <div className="username-availability-row username-availability-ok" role="status" aria-live="polite">
        <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
        <span>Username is available</span>
      </div>
    );
  }

  if (check.status === "taken") {
    return (
      <div className="username-availability-taken" aria-live="polite">
        {!hasFieldError && check.message && (
          <div className="username-availability-error" role="alert">
            {check.message}
          </div>
        )}
        {check.suggestions?.length > 0 && (
          <div className="username-suggestions" role="group" aria-label="Available username suggestions">
            <span className="username-suggestions-label">Try available:</span>
            <div className="username-suggestions-list">
              {check.suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  className="username-suggestion-chip"
                  onClick={() => onSelectSuggestion?.(suggestion)}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  return null;
}
