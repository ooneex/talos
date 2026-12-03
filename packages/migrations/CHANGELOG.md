# Changelog

## [1.2.1](https://github.com/ooneex/talos/releases/tag/@talosjs/migrations@1.2.1) - 2026-07-13

### Changed

- Replace tsgo with tsc in lint scripts across packages| — Franck ([b490c580](https://github.com/ooneex/talos/commit/b490c580))

## [1.2.0](https://github.com/ooneex/talos/releases/tag/@talosjs/migrations@1.2.0) - 2026-07-06

### Added

- Add runLogger for styled migration:up output| — Franck ([0b4bf3e9](https://github.com/ooneex/talos/commit/0b4bf3e9))
- Accept --cache-dir to locate the migration run cache| — Franck ([43009f39](https://github.com/ooneex/talos/commit/43009f39))
- Add per-version migration run cache| — Franck ([c38f53c1](https://github.com/ooneex/talos/commit/c38f53c1))

### Changed

- Harden visibleWidth to strip malformed ANSI escapes| — Franck ([370689d9](https://github.com/ooneex/talos/commit/370689d9))
- Simplify colorize back to auto-depth ANSI| — Franck ([5fec613c](https://github.com/ooneex/talos/commit/5fec613c))
- Extract MIGRATIONS_CACHE_DIR into constants module| — Franck ([aecad987](https://github.com/ooneex/talos/commit/aecad987))
- Cover runLogger and update migration cache tests| — Franck ([f562c7b5](https://github.com/ooneex/talos/commit/f562c7b5))
- Cover per-version migration cache| — Franck ([dbd6fc55](https://github.com/ooneex/talos/commit/dbd6fc55))

### Fixed

- Emit truecolor ANSI to avoid malformed escapes in 16-color terminals| — Franck ([fc127c93](https://github.com/ooneex/talos/commit/fc127c93))

## [1.1.2](https://github.com/ooneex/talos/releases/tag/@talosjs/migrations@1.1.2) - 2026-07-05

### Changed

- Apply biome formatting across packages| — Franck ([5da156c4](https://github.com/ooneex/talos/commit/5da156c4))

## [1.1.1](https://github.com/ooneex/talos/releases/tag/@talosjs/migrations@1.1.1) - 2026-07-05

### Changed

- Revise package READMEs| — Franck ([1b72f01f](https://github.com/ooneex/talos/commit/1b72f01f))
- Update READMEs and skill docs for bun commands and workflow| — Franck ([04ad0400](https://github.com/ooneex/talos/commit/04ad0400))
- Add fmt script to package.json across packages| — Franck ([11513a2f](https://github.com/ooneex/talos/commit/11513a2f))
- Remove per-package npm:publish scripts| — Franck ([90149112](https://github.com/ooneex/talos/commit/90149112))

## [1.1.0](https://github.com/ooneex/talos/releases/tag/@talosjs/migrations@1.1.0) - 2026-07-02

### Added

- Add migrations package| — Franck ([8bcc266f](https://github.com/ooneex/talos/commit/8bcc266f))

## [1.2.2](https://github.com/ooneex/talos/releases/tag/@talosjs/migrations@1.2.2) - 2026-08-09

### Changed

- Reduce complexity and clean up conventions| — Franck ([70aed714](https://github.com/ooneex/talos/commit/70aed714))
- Add explicit constructors and biome-ignore comments for Bun's coverage tool|This commit adds explicit constructors to abstract classes and utility functions — Franck ([4d33ff04](https://github.com/ooneex/talos/commit/4d33ff04))
- Raise coverage thresholds to 99% across all packages| — Franck ([14db3019](https://github.com/ooneex/talos/commit/14db3019))
- Enable coverage thresholds in every package's bunfig.toml| — Franck ([e19e3785](https://github.com/ooneex/talos/commit/e19e3785))

## [1.2.3](https://github.com/ooneex/talos/releases/tag/@talosjs/migrations@1.2.3) - 2026-08-17

### Fixed

- Stop re-running dependencies and order them topologically instead| — Franck ([d5978f08](https://github.com/ooneex/talos/commit/d5978f08))

## [1.2.4](https://github.com/ooneex/talos/releases/tag/@talosjs/migrations@1.2.4) - 2026-08-19

### Changed

- Drop the migration cache and rely on the database state| — Franck ([8a9c34ee](https://github.com/ooneex/talos/commit/8a9c34ee))

### Removed

- Restore the migration cache| — Franck ([a6a069c1](https://github.com/ooneex/talos/commit/a6a069c1))

## [1.2.5](https://github.com/ooneex/talos/releases/tag/@talosjs/migrations@1.2.5) - 2026-08-30

### Changed

- Disable test coverage by default in bunfig| — Franck ([8677a826](https://github.com/ooneex/talos/commit/8677a826))
- Run package tests with parallel isolated workers| — Franck ([aee22840](https://github.com/ooneex/talos/commit/aee22840))

## [1.2.6](https://github.com/ooneex/talos/releases/tag/@talosjs/migrations@1.2.6) - 2026-09-20

### Changed

- Preserve ordered migration execution| — Franck ([01460b42](https://github.com/ooneex/talos/commit/01460b42))

## [1.2.7](https://github.com/ooneex/talos/releases/tag/@talosjs/migrations@1.2.7) - 2026-09-20

### Changed

- @talosjs/migrations@1.2.6| — Franck ([f432c36c](https://github.com/ooneex/talos/commit/f432c36c))

## [1.2.8](https://github.com/ooneex/talos/releases/tag/@talosjs/migrations@1.2.8) - 2026-09-25

## [1.2.9](https://github.com/ooneex/talos/releases/tag/@talosjs/migrations@1.2.9) - 2026-09-25

## [1.2.10](https://github.com/ooneex/talos/releases/tag/@talosjs/migrations@1.2.10) - 2026-09-26

## [1.3.0](https://github.com/ooneex/talos/releases/tag/@talosjs/migrations@1.3.0) - 2026-09-26

### Added

- Run migrations against an application database source|Co-authored-by: Cursor <cursoragent@cursor.com> — Franck ([79e453c2](https://github.com/ooneex/talos/commit/79e453c2))

### Changed

- Inline migration templates and drop text-file fixtures|Co-authored-by: Cursor <cursoragent@cursor.com> — Franck ([ae7d288d](https://github.com/ooneex/talos/commit/ae7d288d))

## [1.3.1](https://github.com/ooneex/talos/releases/tag/@talosjs/migrations@1.3.1) - 2026-10-13

### Changed

- Run package lint through bun check|Co-authored-by: Cursor <cursoragent@cursor.com> — Franck ([de3ee05c](https://github.com/ooneex/talos/commit/de3ee05c))

## [1.3.2](https://github.com/ooneex/talos/releases/tag/@talosjs/migrations@1.3.2) - 2026-11-24

### Changed

- Update sources and tests| — Franck ([4dd00f24](https://github.com/ooneex/talos/commit/4dd00f24))
- Replace Biome with bun fmt across the workspace|Co-authored-by: Cursor <cursoragent@cursor.com> — Franck ([939ce67c](https://github.com/ooneex/talos/commit/939ce67c))

## [1.3.3](https://github.com/ooneex/talos/releases/tag/@talosjs/migrations@1.3.3) - 2026-12-03

### Fixed

- Run --drop even when no migration is registered| — Franck ([69e542ef](https://github.com/ooneex/talos/commit/69e542ef))

