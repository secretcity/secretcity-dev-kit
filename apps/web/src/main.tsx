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

// The Content Security Policy in public/_headers allows no inline <style> elements. Base UI (under
// Kumo) would otherwise insert one; its single rule lives in style.css instead.
createRoot(appElement).render(
  <StrictMode>
    <CSPProvider disableStyleElements>
      <RouterProvider router={router} />
    </CSPProvider>
  </StrictMode>,
);
