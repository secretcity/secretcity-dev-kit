---
type: decision
description: "Use per-app Alchemy stacks and shared account state for supporting resources while Workers Builds owns Worker code deployments."
status: accepted
date: 2026-10-03
deciders: [maintainer]
supersedes: []
tags: [decision, cloudflare, alchemy]
---

# Alchemy app resource lifecycle

> Note for the public release: this record is kept as written. It names the maintainer's private tooling (`cf-vault`, the account baseline repository, an agent deployment guard); the kit needs none of them.

## Context

The kit's [architecture](../docs/architecture.md) assigns Worker builds, production deployment, and branch Previews to Workers Builds. It does not define an app-repository mechanism for creating or tracking supporting Cloudflare resources. The base kit's baseline Worker currently has no D1, KV, R2, Queue, Workflow, or Durable Object binding, while consumers may need such resources.

A separate account baseline repository, [`alchemy-cloudflare`](https://github.com/secretcity/alchemy-cloudflare), owns the account-level Cloudflare configuration and `Cloudflare.state()` backend. That stack is intended for account-wide configuration/shared resources. Alchemy's Cloudflare state-store service is account-level and reused across stacks and stages; it is a backend for resource state, not a copy of application resources in each app repo.

Workers Builds supports production builds from the configured production branch and branch Previews from non-production branches. Per the [Workers Preview resource matrix](https://developers.cloudflare.com/workers/previews/resources/), distinct Preview URLs do not isolate shared D1, KV, R2, or other account-level resource bindings.

## Decision

We will keep account-wide Cloudflare configuration and genuinely shared resources in the account baseline repository. Each app repository will contain a uniquely identified Alchemy Stack that uses the shared account-level `Cloudflare.state()` backend and manages only that app's explicitly declared supporting resources. The kit provides the stack and the plan/deploy task interface, but no speculative resource by default. Workers Builds remains the sole routine owner of each app Worker's code build, production deployment, and branch Preview; Alchemy must not upload or deploy that Worker script.

We considered keeping resource creation as manual/cf-vault bootstrap, but it does not give app-owned resources a repeatable, versioned lifecycle. We considered moving the app Worker and all resources to Alchemy, but that would replace the selected Workers Builds Preview and GitHub status path. We also considered putting all app resources in the central account stack, but that would make independent app stages and teardown less clear. The chosen ownership split keeps one manager per resource and per deployment surface.

## Consequences

- The Alchemy Stack name is derived from the app's stable `service.yaml` ID; each app uses explicit stages so remote state is namespaced and consumer clones do not collide.
- The state-store Worker is bootstrapped once for the account and reused. It is not included as a managed app resource or duplicated by template clones.
- A kit clone with no supporting resources has a valid no-op Alchemy plan. Adding D1, R2, KV, or another resource is an explicit capability decision with its own tests, bindings, Preview data policy, and cleanup behavior.
- Alchemy resource outputs must be handed to `cloudflare.config.ts` and Workers Builds through a reviewed, non-secret configuration path. A resource is not considered integrated until the same binding is validated in a Worker Preview.
- Alchemy operations use an explicitly selected local Alchemy profile; profile credentials remain outside Git. The global deployment guard must allow only exact Alchemy stack entrypoints and stages. Resource changes and destructive lifecycle operations remain human-authorized; no general Pi or untrusted CI job receives account-wide write credentials.
- The system now has two infrastructure tools with separate ownership: Alchemy for supporting-resource state and Workers Builds for Worker code. A drift boundary and a binding/configuration handoff must be maintained.
- The decision is easy to reverse before any app resources are deployed. After a stack owns persistent resources, moving stack IDs, stages, or providers requires a state migration that preserves resource data.
