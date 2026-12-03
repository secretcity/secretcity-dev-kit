// A stack with no resources and in-memory state, for the engine test. It needs no account.
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

export default Alchemy.Stack(
  "empty-app",
  { providers: Layer.empty, state: Alchemy.inMemoryState() },
  Effect.succeed({ serviceId: "empty-app" }),
);
