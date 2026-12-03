import { authenticateAccessRequest } from "@secretcity/app-worker/access";
import type { AppWorkerEnvironment, Env } from "./types.ts";

/**
 * The service's routes. Every request is authenticated with Access (baseline BL-501); a service
 * accepts Access service tokens for machine clients and never a local identity.
 */
export default {
  async fetch(request: Request, env: AppWorkerEnvironment): Promise<Response> {
    const authentication = await authenticateAccessRequest(request, env, {
      allowServiceTokens: true,
    });
    if (!authentication.ok) return new Response("denied", { status: 401 });

    const url = new URL(request.url);
    if (url.pathname === "/api/health" && request.method === "GET") {
      return Response.json({ status: "ok" }, { headers: { "cache-control": "no-store" } });
    }
    return new Response("not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
