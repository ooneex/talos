// `seed:run` — run every module's seeds, one module at a time, streaming
// each seed as it lands under a progress bar, then a report. See
// [`module_scripts`](crate::utils) for the run itself.
//
// Each module's `bin/seed/run.ts` resolves `MainDatabase` from the container.
// The seeds package loads the app env before that script body runs.

use std::path::PathBuf;

use clap::Args;

use crate::utils::{ModuleScriptsOptions, current_dir, info, run_module_scripts};
use crate::utils::{excluded_names, wanted_names};

#[derive(Args, Debug)]
pub struct SeedRunArgs {
    /// Only seed modules whose directory name matches (comma-separated).
    #[arg(long)]
    pub modules: Option<String>,

    /// Alias for --modules (comma-separated).
    #[arg(long)]
    pub packages: Option<String>,

    /// Skip modules whose directory name matches (comma-separated), even
    /// when --modules/--packages names them.
    #[arg(long)]
    pub exclude: Option<String>,

    /// Re-run every seed from scratch, ignoring the cache.
    #[arg(long, default_value_t = false)]
    pub drop: bool,

    /// The `APP_ENV` every seed script runs under.
    #[arg(long)]
    pub env: Option<String>,

    /// Print the output of every module that fails.
    #[arg(long, default_value_t = false)]
    pub logs: bool,

    /// Skip reading and writing the seed cache.
    #[arg(long, default_value_t = false)]
    pub no_cache: bool,

    /// Working directory (defaults to the current directory).
    #[arg(long)]
    pub cwd: Option<String>,
}

pub fn run(args: &SeedRunArgs) {
    if !execute(args) {
        std::process::exit(1);
    }
}

/// The `APP_ENV` the seeds will actually run under: what `--env` asks for,
/// otherwise whatever the shell already exports, otherwise the same
/// `production` the app falls back to when the variable is unset.
fn active_env(args: &SeedRunArgs) -> String {
    args.env
        .clone()
        .or_else(|| std::env::var("APP_ENV").ok())
        .filter(|env| !env.is_empty())
        .unwrap_or_else(|| "production".to_string())
}

/// Run every module's seeds and print the report, returning whether the run
/// succeeded.
pub fn execute(args: &SeedRunArgs) -> bool {
    let root = args
        .cwd
        .clone()
        .map(PathBuf::from)
        .unwrap_or_else(current_dir);

    info(format!("Seeding under APP_ENV={}", active_env(args)));

    run_module_scripts(
        &root,
        ModuleScriptsOptions {
            bin_path: &["bin", "seed", "run.ts"],
            script: "seed:run",
            group: "Seed",
            title: "Seed report",
            done: "seeded",
            clean: "Every seed ran",
            cache_dir: "var/cache/seeds",
            drop: args.drop,
            drop_is_global: false,
            env: args.env.clone(),
            version: None,
            modules: wanted_names(args.modules.as_deref(), args.packages.as_deref()),
            exclude: excluded_names(args.exclude.as_deref()),
            no_cache: args.no_cache,
            reverse: false,
        },
        args.logs,
    )
}
