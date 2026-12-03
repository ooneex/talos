use clap::Parser;
use cli::commands::seed_run::SeedRunArgs;

#[derive(Parser)]
struct TestCli {
    #[command(flatten)]
    args: SeedRunArgs,
}

#[test]
fn seed_run_parses_all_flags() {
    let cli = TestCli::try_parse_from([
        "talos",
        "--modules",
        "user,billing",
        "--packages",
        "color",
        "--exclude",
        "billing",
        "--drop",
        "--env",
        "test",
        "--logs",
        "--no-cache",
        "--cwd",
        "./here",
    ])
    .expect("valid arguments should parse");

    assert_eq!(cli.args.modules.as_deref(), Some("user,billing"));
    assert_eq!(cli.args.packages.as_deref(), Some("color"));
    assert_eq!(cli.args.exclude.as_deref(), Some("billing"));
    assert!(cli.args.drop);
    assert_eq!(cli.args.env.as_deref(), Some("test"));
    assert!(cli.args.logs);
    assert!(cli.args.no_cache);
    assert_eq!(cli.args.cwd.as_deref(), Some("./here"));
}

#[test]
fn seed_run_defaults_are_empty() {
    let cli = TestCli::try_parse_from(["talos"]).expect("no arguments is valid");

    assert!(cli.args.modules.is_none());
    assert!(cli.args.packages.is_none());
    assert!(cli.args.exclude.is_none());
    assert!(!cli.args.drop);
    assert!(cli.args.env.is_none());
    assert!(!cli.args.logs);
    assert!(!cli.args.no_cache);
    assert!(cli.args.cwd.is_none());
}

#[test]
fn seed_run_rejects_unknown_flag() {
    assert!(TestCli::try_parse_from(["talos", "--definitely-not-a-flag"]).is_err());
}
