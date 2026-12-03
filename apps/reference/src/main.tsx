import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { CSPProvider } from "@cloudflare/kumo/primitives/csp-provider";
import { RouterProvider } from "@tanstack/react-router";
import "./style.css";
import { router } from "./router.tsx";

const appElement = document.getElementById("app");
if (!appElement) {
  throw new Error("App mount point #app is missing.");
}

// Base UI (under Kumo) would insert an inline <style> element; its single rule lives in style.css
// instead, so a strict Content Security Policy works here as it does in the app.
createRoot(appElement).render(
  <StrictMode>
    <CSPProvider disableStyleElements>
      <RouterProvider router={router} />
    </CSPProvider>
  </StrictMode>,
);
