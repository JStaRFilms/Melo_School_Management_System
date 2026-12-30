"use client";

import { createContext, useContext, useEffect, useId, useState, type ReactNode } from "react";
import { EyeOff } from "lucide-react";
import { RedactableText, workspaceControlClass } from "@school/ui";

const storageKey = "melo.platform.streamPrivacy";
type Kind = "email" | "name";

type StreamPrivacy = {
  enabled: boolean;
  ready: boolean;
  setEnabled: (enabled: boolean) => void;
  isRedacted: (id: string, value: string) => boolean;
  toggleItem: (id: string, value: string) => void;
};

const StreamPrivacyContext = createContext<StreamPrivacy | null>(null);

export function StreamPrivacyProvider({ children, scope }: { children: ReactNode; scope?: string }) {
  const [preference, setPreference] = useState<boolean | null>(null);
  const [exceptions, setExceptions] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [previousScope, setPreviousScope] = useState(scope);
  if (previousScope !== scope) {
    setPreviousScope(scope);
    setExceptions(new Map());
  }
  // SSR and the first hydration render must never guess that privacy is off.
  const enabled = preference ?? true;

  useEffect(() => {
    try {
      setPreference(window.localStorage.getItem(storageKey) === "true");
    } catch {
      setPreference(true);
    }
    function syncPreference(event: StorageEvent) {
      if (event.key !== storageKey) return;
      setExceptions(new Map());
      setPreference(event.newValue === "true");
    }
    window.addEventListener("storage", syncPreference);
    return () => window.removeEventListener("storage", syncPreference);
  }, []);

  function setEnabled(next: boolean) {
    try {
      window.localStorage.setItem(storageKey, String(next));
    } catch {
      // The control still works for this visit if the browser blocks storage writes.
    }
    setExceptions(new Map());
    setPreference(next);
  }

  return <StreamPrivacyContext.Provider value={{
    enabled,
    ready: preference !== null,
    setEnabled,
    isRedacted: (id, value) => enabled !== (exceptions.get(id) === value),
    toggleItem: (id, value) => {
      if (preference === null) return;
      setExceptions(previous => {
        const next = new Map(previous);
        if (next.get(id) === value) next.delete(id);
        else next.set(id, value);
        return next;
      });
    },
  }}>{children}</StreamPrivacyContext.Provider>;
}

export function useStreamPrivacy() {
  const context = useContext(StreamPrivacyContext);
  if (!context) throw new Error("StreamPrivacyProvider is required");
  return context;
}

export function StreamPrivacyToggle() {
  const { enabled, ready, setEnabled } = useStreamPrivacy();
  return <button type="button" className={`${workspaceControlClass} aria-pressed:border-ui-accent-fg aria-pressed:bg-ui-surface-subtle`}
    aria-pressed={enabled} disabled={!ready} title="Hide names & emails" onClick={() => setEnabled(!enabled)}>
    <EyeOff className="size-4" aria-hidden="true" /> Stream privacy
  </button>;
}

export function PlatformRedactable({ value, kind, id }: {
  value: string;
  kind: Kind;
  id: string;
}) {
  const { isRedacted, toggleItem } = useStreamPrivacy();
  const item = `${kind}:${id}`;
  return <RedactableText value={value} kind={kind} redacted={isRedacted(item, value)} onToggle={() => toggleItem(item, value)} />;
}

// Editable values stay in form state, not in hidden input attributes.
export function PlatformPrivateFields({ label, children }: { label: string; children: ReactNode }) {
  const id = `private-fields:${useId()}`;
  const { enabled, isRedacted, toggleItem } = useStreamPrivacy();
  const hidden = isRedacted(id, label);
  return <>
    {enabled && <button type="button" className={workspaceControlClass} aria-expanded={!hidden} onClick={() => toggleItem(id, label)}>
      {hidden ? "Show" : "Hide"} {label}
    </button>}
    {!hidden && children}
  </>;
}
