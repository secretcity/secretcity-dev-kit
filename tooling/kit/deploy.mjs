// `vp run deploy` and `vp run infra:deploy` are not an apply path any more. A production change goes
// through two commands (docs/delivery.md, docs/design/guarded-apply.md):
//
//   vp run infra:plan             anyone, agents included: prints the plan and a plan code
//   vp run infra:apply <code>     a person, at their own terminal, on a clean checkout of origin/main
//
// This file only says so and exits with 2. It starts no process and reads no credential.
console.error(`vp run deploy no longer applies anything.

  1. Run:  vp run infra:plan
     It prints what would change and a plan code such as ABCD-1234-EFGH. Read it.
  2. A person runs, at their own terminal, on a clean checkout of origin/main:
            vp run infra:apply ABCD-1234-EFGH
     It checks the plan is still the one you read, exports the state, applies it, and requires an
     empty plan afterwards.

  vp run infra:drift   checks production against the code and the stack's record (read-only)
  vp run infra:unlock  a person clears a stale apply lock
  docs/delivery.md has the whole path.`);
process.exit(2);
