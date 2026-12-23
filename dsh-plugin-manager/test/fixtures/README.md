# Test fixtures

Synthetic, repo-local inputs for the manager tests. Nothing here is read from a
developer's profile or home directory, and the legacy profile below is a
throwaway shape that only exercises the migration path.

- `js-yaml/` — runtime subset of the public `js-yaml` package, MIT licensed
  (see `js-yaml/LICENSE` and `js-yaml/package.json`). It is copied into each
  throwaway profile's `node_modules/js-yaml` by the tests so the YAML engine and
  legacy migration can be exercised offline and hermetically.
- `legacy-profile/` — a small pre-migration profile: manager-owned rows and old
  `devDependencies` entries alongside an unrelated official row, a dependency
  that must survive, and a disabled override.

These fixtures are test data only. Do not add real user paths, credentials,
provider endpoints or private channel names here.
