"use client";

import { useEffect, useState } from "react";

/** Omit server state on public pages that only know whether the browser is offline. */
export function ConnectionIndicator({ connected, authenticated }: {
  connected?: boolean;
  authenticated?: boolean;
}) {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  const issue = !online ? "Browser offline" : authenticated === false ? "Sign in required" : connected === false ? "Server reconnecting" : undefined;
  return <span role="status" aria-live="polite" hidden={!issue} title={issue} className="melo-connection-indicator">
    {issue && <>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 20h.01M8.5 16.429a5 5 0 0 1 7 0M5 12.859a10 10 0 0 1 5.17-2.69M19 12.859a10 10 0 0 0-2.007-1.523M2 8.82a15 15 0 0 1 4.177-2.643M22 8.82a15 15 0 0 0-11.288-3.764M2 2l20 20" />
      </svg>
      <span className="melo-connection-label">{issue}</span>
    </>}
  </span>;
}
