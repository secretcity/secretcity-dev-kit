import type { BaselineProject } from "../baseline-check-types.ts";

/** A D1, R2, KV or Queue resource the Worker binds in the Worker configuration (production or Preview). */
export interface BoundResource {
  readonly kind: "D1 database" | "R2 bucket" | "KV namespace" | "Queue";
  /** The binding name the Worker code uses. */
  readonly binding: string | undefined;
  /** The resource's own name; KV namespaces are bound by id, so they have none. */
  readonly name: string | undefined;
  /** True when the binding is a ref (`Resource.ref`) to a resource another stack owns. */
  readonly handWritten: boolean;
  /** The stack a ref names as the owner (`{ stack }`), when it is a ref. */
  readonly owner: string | undefined;
}

/**
 * One `alchemy.external` entry of service.yaml: a binding whose resource another stack declares.
 * `owner` is the stack name the ref names (`Resource.ref(id, { stack })`).
 */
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
  // Every Worker of a stage binds its own resources: the kit's Worker and each extra one.
  const collectAll = (stage: Record<string, unknown> | undefined) => {
    if (!stage) return;
    for (const worker of [
      stage,
      ...(Array.isArray(stage.extraWorkers) ? stage.extraWorkers : []),
    ]) {
      collect(recordOf(worker));
    }
  };
  const collect = (scope: Record<string, unknown> | undefined) => {
    if (!scope) return;
    for (const database of Array.isArray(scope.d1_databases) ? scope.d1_databases : []) {
      const entry = recordOf(database);
      resources.push({
        kind: "D1 database",
        binding: stringOf(entry?.binding),
        name: stringOf(entry?.database_name),
        handWritten: entry?.external === true,
        owner: stringOf(entry?.owner),
      });
    }
    for (const bucket of Array.isArray(scope.r2_buckets) ? scope.r2_buckets : []) {
      const entry = recordOf(bucket);
      resources.push({
        kind: "R2 bucket",
        binding: stringOf(entry?.binding),
        name: stringOf(entry?.bucket_name),
        handWritten: entry?.external === true,
        owner: stringOf(entry?.owner),
      });
    }
    for (const namespace of Array.isArray(scope.kv_namespaces) ? scope.kv_namespaces : []) {
      resources.push({
        kind: "KV namespace",
        binding: stringOf(recordOf(namespace)?.binding),
        name: undefined,
        handWritten: recordOf(namespace)?.external === true,
        owner: stringOf(recordOf(namespace)?.owner),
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
        owner: stringOf(entry?.owner),
      });
    }
  };
  collectAll(data);
  collectAll(recordOf(data?.previews));
  for (const stage of Object.values(recordOf(data?.previewStages) ?? {})) {
    collectAll(recordOf(stage));
  }
  // A resource bound under the same name in both modes is one resource.
  return resources.filter(
    (resource, index) =>
      resources.findIndex(
        (other) =>
          other.kind === resource.kind &&
          other.binding === resource.binding &&
          other.owner === resource.owner &&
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

/** True when a ref's binding is listed in service.yaml `alchemy.external` with the stack it names. */
export function isExternallyOwned(project: BaselineProject, resource: BoundResource): boolean {
  return (
    resource.binding !== undefined &&
    readExternalBindings(project).entries.some(
      (entry) => entry.binding === resource.binding && entry.owner === resource.owner,
    )
  );
}

/** True when the stack constructs an Access application for production. */
export function declaresAccessApplication(project: BaselineProject): boolean {
  const declared = project.workerConfig.data?.declared;
  return Array.isArray(declared) && declared.some((item) => recordOf(item)?.kind === "Application");
}
