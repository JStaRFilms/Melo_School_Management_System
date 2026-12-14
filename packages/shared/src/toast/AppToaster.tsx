"use client";

import React from "react";
import { Toaster } from "sonner";
import { APP_TOAST_POSITION } from "./defaults";

export function AppToaster() {
  const [theme, setTheme] = React.useState<"light" | "dark">("light");

  React.useEffect(() => {
    const root = document.documentElement;
    const syncTheme = () => setTheme(root.classList.contains("dark") ? "dark" : "light");
    const observer = new MutationObserver(syncTheme);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    syncTheme();
    return () => observer.disconnect();
  }, []);

  return (
    <Toaster
      className="app-toaster"
      position={APP_TOAST_POSITION}
      theme={theme}
      closeButton
      expand={false}
      visibleToasts={4}
      toastOptions={{
        classNames: {
          toast: "app-toast",
          icon: "app-toast-icon",
          title: "app-toast-title",
          description: "app-toast-description",
          actionButton: "app-toast-action",
          cancelButton: "app-toast-cancel",
          closeButton: "app-toast-close",
        },
      }}
    />
  );
}
