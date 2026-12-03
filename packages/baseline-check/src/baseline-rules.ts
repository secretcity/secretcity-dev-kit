import type { ManualRule, StaticRule } from "./baseline-check-types.ts";
import { agentRules } from "./rules/agent-rules.ts";
import { alchemyRules } from "./rules/alchemy-rules.ts";
import { appRoleRules } from "./rules/app-role-rules.ts";
import { deliveryRules } from "./rules/delivery-rules.ts";
import { directoryRules } from "./rules/directory-rules.ts";
import { identityRules } from "./rules/identity-rules.ts";
import { lookAndFeelRules } from "./rules/look-and-feel-rules.ts";
import { routingRules } from "./rules/routing-rules.ts";
import { upgradabilityRules } from "./rules/upgradability-rules.ts";
import { workerRules } from "./rules/worker-rules.ts";

/** Every rule baseline-check knows, in id order. */
export const BASELINE_RULES: readonly (StaticRule | ManualRule)[] = [
  ...identityRules,
  ...directoryRules,
  ...appRoleRules,
  ...agentRules,
  ...lookAndFeelRules,
  ...routingRules,
  ...workerRules,
  ...alchemyRules,
  ...deliveryRules,
  ...upgradabilityRules,
].sort((left, right) => left.id.localeCompare(right.id));

/** The baseline version these rules implement. */
export const BASELINE_VERSION = "2.0.0";
