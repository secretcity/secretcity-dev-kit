import type { BaselineProject } from "../baseline-check-types.ts";

/** A D1, R2, KV or Queue resource the Worker binds in the Worker configuration (production or Preview). */
export interface BoundResource {
  readonly kind: "D1 database" | "R2 bucket" | "KV namespace" | "Queue";
  /** The binding name the Worker code uses. */
  readonly binding: string | undefined;
  /** The resource's own name; KV namespaces are bound by id, so they have none. */
  readonly name: string | undefined;
  /** True when the binding is written by hand for a resource the stack does not construct. */
  readonly handWritten: boolean;
}

/** One `alchemy.external` entry of service.yaml: a binding whose resource another stack declares. */
export interface ExternalBinding {
  readonly binding: string;
  readonly owner: string;
  readonly reason?: string;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function stringOf(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** Every D1, R2, KV and Queue binding in the Worker configuration, production and Preview. */
export function listBoundResources(project: BaselineProject): readonly BoundResource[] {
  const data = project.workerConfig.data;
  const resources: BoundResource[] = [];
  const collect = (scope: Record<string, unknown> | undefined) => {
    if (!scope) return;
    for (const database of Array.isArray(scope.d1_databases) ? scope.d1_databases : []) {
      const entry = recordOf(database);
      resources.push({
        kind: "D1 database",
        binding: stringOf(entry?.binding),
        name: stringOf(entry?.database_name),
        handWritten: entry?.external === true,
      });
    }
    for (const bucket of Array.isArray(scope.r2_buckets) ? scope.r2_buckets : []) {
      const entry = recordOf(bucket);
      resources.push({
        kind: "R2 bucket",
        binding: stringOf(entry?.binding),
        name: stringOf(entry?.bucket_name),
        handWritten: entry?.external === true,
      });
    }
    for (const namespace of Array.isArray(scope.kv_namespaces) ? scope.kv_namespaces : []) {
      resources.push({
        kind: "KV namespace",
        binding: stringOf(recordOf(namespace)?.binding),
        name: undefined,
        handWritten: recordOf(namespace)?.external === true,
      });
    }
    const producers = recordOf(scope.queues)?.producers;
    for (const producer of Array.isArray(producers) ? producers : []) {
      const entry = recordOf(producer);
      resources.push({
        kind: "Queue",
        binding: stringOf(entry?.binding),
        name: stringOf(entry?.queue),
        handWritten: entry?.external === true,
      });
    }
  };
  collect(data);
  collect(recordOf(data?.previews));
  // A resource bound under the same name in both modes is one resource.
  return resources.filter(
    (resource, index) =>
      resources.findIndex(
        (other) =>
          other.kind === resource.kind &&
          other.binding === resource.binding &&
          other.name === resource.name,
      ) === index,
  );
}

/** The well-formed `alchemy.external` entries of service.yaml, and the count of malformed ones. */
export function readExternalBindings(project: BaselineProject): {
  readonly entries: readonly ExternalBinding[];
  readonly malformed: number;
} {
  const list = recordOf(project.serviceYaml.data?.alchemy)?.external;
  if (list === undefined || list === null) return { entries: [], malformed: 0 };
  if (!Array.isArray(list)) return { entries: [], malformed: 1 };
  const entries: ExternalBinding[] = [];
  let malformed = 0;
  for (const item of list) {
    const binding = stringOf(recordOf(item)?.binding);
    const owner = stringOf(recordOf(item)?.owner);
    const reason = recordOf(item)?.reason;
    if (
      binding === undefined ||
      owner === undefined ||
      (reason !== undefined && typeof reason !== "string")
    ) {
      malformed += 1;
    } else {
      entries.push(typeof reason === "string" ? { binding, owner, reason } : { binding, owner });
    }
  }
  return { entries, malformed };
}

/** True when a resource's binding is listed in service.yaml `alchemy.external`. */
export function isExternallyOwned(project: BaselineProject, resource: BoundResource): boolean {
  return (
    resource.binding !== undefined &&
    readExternalBindings(project).entries.some((entry) => entry.binding === resource.binding)
  );
}

/** True when the stack constructs an Access application for production. */
export function declaresAccessApplication(project: BaselineProject): boolean {
  const declared = project.workerConfig.data?.declared;
  return Array.isArray(declared) && declared.some((item) => recordOf(item)?.kind === "Application");
}
