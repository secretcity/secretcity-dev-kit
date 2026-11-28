import { authenticateAccessRequest } from "@secretcity/app-worker/access";

export default {
  async fetch(request: Request, env: { ACCESS_AUD: string; ACCESS_TEAM_DOMAIN: string }) {
    const authentication = await authenticateAccessRequest(request, env, {
      allowServiceTokens: true,
      allowLocalIdentity: import.meta.env.DEV,
    });
    return authentication.ok ? new Response("ok") : new Response("denied", { status: 401 });
  },
  async queue(batch: { messages: readonly { ack(): void }[] }) {
    for (const message of batch.messages) message.ack();
  },
};
