//! The commands that run a script a module ships in its `bin/` folder.
//!
//! `migration:up`, `migration:down`, `seed:run` and `command:run` all resolve a
//! `.ts` entry point inside each module and hand it to bun. The fixture's entry
//! points print their arguments, so a run is a few milliseconds and the test can
//! read back exactly what the command passed along.

use std::fs;
#[cfg(unix)]
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

#[cfg(unix)]
use portable_pty::{CommandBuilder, PtySize, native_pty_system};

fn write(path: &Path, content: &str) {
    fs::create_dir_all(path.parent().expect("a parent")).expect("create parent");
    fs::write(path, content).expect("write file");
}

/// A script that writes its arguments to a file beside the workspace, so the
/// test can assert on what it was called with.
fn recorder(log: &Path) -> String {
    format!(
        "await Bun.write({:?}, process.argv.slice(2).join(\" \") + \"\\n\");\nconsole.log(\"ran\");\n",
        log.to_string_lossy()
    )
}

/// A workspace with one module carrying every bin entry point.
fn workspace() -> (tempfile::TempDir, PathBuf, PathBuf) {
    let dir = tempfile::tempdir().expect("create temp dir");
    let root = dir.path().to_path_buf();
    let log = root.join("calls.log");

    write(&root.join("package.json"), "{ \"name\": \"scratch\" }\n");
    let user = root.join("modules/user");
    write(
        &user.join("package.json"),
        "{ \"name\": \"@module/user\" }\n",
    );
    write(&user.join("bin/migration/up.ts"), &recorder(&log));
    write(&user.join("bin/migration/down.ts"), &recorder(&log));
    write(&user.join("bin/seed/run.ts"), &recorder(&log));
    write(&user.join("bin/command/run.ts"), &recorder(&log));
    write(
        &user.join("src/commands/SyncCommand.ts"),
        "export class SyncCommand {\n  getName(): string { return \"sync:users\"; }\n}\n",
    );

    (dir, root, log)
}

fn talos(root: &Path, args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_talos"))
        .args(args)
        .arg(format!("--cwd={}", root.display()))
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .output()
        .expect("the talos binary should run")
}

/// Runs the binary on a pseudo-terminal, where it can prompt, and answers the
/// confirmation with `answer` once it shows up. Returns whether the run
/// succeeded and everything the terminal showed.
#[cfg(unix)]
fn talos_answering(root: &Path, args: &[&str], answer: &str) -> (bool, String) {
    let pair = native_pty_system()
        .openpty(PtySize {
            rows: 24,
            cols: 400,
            pixel_width: 0,
            pixel_height: 0,
        })
        .expect("open a pseudo-terminal");

    let mut command = CommandBuilder::new(env!("CARGO_BIN_EXE_talos"));
    command.args(args);
    command.arg(format!("--cwd={}", root.display()));
    command.env("NO_COLOR", "1");
    command.env("TERM", "xterm");

    let mut child = pair
        .slave
        .spawn_command(command)
        .expect("the talos binary should run");
    // The reader only sees the end of the output once no slave is left open.
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().expect("a pty reader");
    let mut writer = pair.master.take_writer().expect("a pty writer");

    let mut shown = Vec::new();
    let mut answered = false;
    let mut chunk = [0u8; 1024];
    // Linux reports the closed terminal as an error rather than an empty read.
    while let Ok(read) = reader.read(&mut chunk) {
        if read == 0 {
            break;
        }
        shown.extend_from_slice(&chunk[..read]);
        if !answered && String::from_utf8_lossy(&shown).contains("Drop the entire database?") {
            writer.write_all(answer.as_bytes()).expect("answer");
            writer.flush().expect("send the answer");
            answered = true;
        }
    }

    let status = child.wait().expect("the run should end");
    let shown = String::from_utf8_lossy(&shown).into_owned();
    assert!(answered, "the run never asked for confirmation: {shown}");
    (status.success(), shown)
}

fn text(output: &Output) -> String {
    format!(
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    )
}

fn calls(log: &Path) -> String {
    fs::read_to_string(log).unwrap_or_default()
}

// ---------------------------------------------------------------------------
// migrations and seeds
// ---------------------------------------------------------------------------

#[test]
fn migration_up_runs_every_modules_entry_point_and_says_which_one_it_ran() {
    let (_dir, root, log) = workspace();

    let output = talos(&root, &["migration:up"]);

    assert!(output.status.success(), "{}", text(&output));
    assert!(
        text(&output).contains("@module/user"),
        "the module is named by its package: {}",
        text(&output)
    );
    assert!(
        calls(&log).contains("--cache-dir"),
        "the run is given a cache directory: {}",
        calls(&log)
    );
}

#[cfg(unix)]
#[test]
fn drop_and_no_cache_are_passed_through_to_the_script() {
    let (_dir, root, log) = workspace();

    talos_answering(&root, &["migration:up", "--drop", "--no-cache"], "y");

    let recorded = calls(&log);
    assert!(recorded.contains("--drop"), "{recorded}");
    assert!(recorded.contains("--no-cache"), "{recorded}");
}

/// A workspace with two modules, each recording into its own log, so a run can
/// be read back per module.
fn two_module_workspace(bin_path: &str) -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::tempdir().expect("create temp dir");
    let root = dir.path().to_path_buf();

    write(&root.join("package.json"), "{ \"name\": \"scratch\" }\n");
    for name in ["alpha", "beta"] {
        let module = root.join("modules").join(name);
        write(
            &module.join("package.json"),
            &format!("{{ \"name\": \"@module/{name}\" }}\n"),
        );
        write(
            &module.join(bin_path),
            &recorder(&root.join(format!("{name}.log"))),
        );
    }

    (dir, root)
}

/// Overwrites each module's script with one that brackets a pause, so the log
/// shows both which module ran first and whether the two overlapped.
fn record_run_order(root: &Path, bin_path: &str, log: &Path) {
    for name in ["alpha", "beta"] {
        write(
            &root.join(format!("modules/{name}/{bin_path}")),
            &format!(
                "import {{ appendFileSync }} from \"node:fs\";\nappendFileSync({:?}, \"start {name}\\n\");\nawait Bun.sleep(300);\nappendFileSync({:?}, \"end {name}\\n\");\n",
                log.to_string_lossy(),
                log.to_string_lossy()
            ),
        );
    }
}

#[cfg(unix)]
#[test]
fn only_the_first_module_is_told_to_drop_the_database() {
    let (_dir, root) = two_module_workspace("bin/migration/up.ts");

    let (succeeded, shown) = talos_answering(&root, &["migration:up", "--drop"], "y");

    assert!(succeeded, "{shown}");
    let alpha = calls(&root.join("alpha.log"));
    let beta = calls(&root.join("beta.log"));
    assert!(alpha.contains("--drop"), "the first module drops: {alpha}");
    assert!(
        !beta.contains("--drop"),
        "a later drop would wipe what the modules before it applied: {beta}"
    );
}

#[cfg(unix)]
#[test]
fn dropping_clears_the_cache_directory_the_drop_invalidates() {
    let (_dir, root) = two_module_workspace("bin/migration/up.ts");
    let stale = root.join("var/cache/migrations/beta/20260812081730499.json");
    write(&stale, "{}\n");

    talos_answering(&root, &["migration:up", "--drop"], "y");

    assert!(
        !stale.exists(),
        "a cached 'already applied' marker outlives the database it described"
    );
}

#[test]
fn modules_sharing_a_database_run_one_at_a_time() {
    let (_dir, root) = two_module_workspace("bin/migration/up.ts");
    let log = root.join("order.log");
    record_run_order(&root, "bin/migration/up.ts", &log);

    let output = talos(&root, &["migration:up"]);

    assert!(output.status.success(), "{}", text(&output));
    assert_eq!(
        calls(&log),
        "start alpha\nend alpha\nstart beta\nend beta\n",
        "two modules applying the same shared migration at once race on it"
    );
}

#[test]
fn rolling_back_walks_the_modules_in_the_reverse_order_it_applied_them() {
    let (_dir, root) = two_module_workspace("bin/migration/down.ts");
    let log = root.join("order.log");
    record_run_order(&root, "bin/migration/down.ts", &log);

    let output = talos(&root, &["migration:down"]);

    assert!(output.status.success(), "{}", text(&output));
    assert_eq!(
        calls(&log),
        "start beta\nend beta\nstart alpha\nend alpha\n",
        "a module stacked on another module's tables has to be undone first"
    );
}

#[test]
fn seeding_runs_one_module_at_a_time_in_the_order_the_migrations_did() {
    let (_dir, root) = two_module_workspace("bin/seed/run.ts");
    let log = root.join("order.log");
    record_run_order(&root, "bin/seed/run.ts", &log);

    let output = talos(&root, &["seed:run"]);

    assert!(output.status.success(), "{}", text(&output));
    assert_eq!(
        calls(&log),
        "start alpha\nend alpha\nstart beta\nend beta\n",
        "a seed inserting rows another module's seed points at must land first"
    );
}

#[test]
fn only_the_first_seeded_module_is_told_to_drop_the_database() {
    let (_dir, root) = two_module_workspace("bin/seed/run.ts");
    let stale = root.join("var/cache/seeds/beta/users.json");
    write(&stale, "{}\n");

    let output = talos(&root, &["seed:run", "--drop"]);

    assert!(output.status.success(), "{}", text(&output));
    let alpha = calls(&root.join("alpha.log"));
    let beta = calls(&root.join("beta.log"));
    assert!(alpha.contains("--drop"), "the first module drops: {alpha}");
    assert!(
        !beta.contains("--drop"),
        "a later drop would wipe the rows the modules before it seeded: {beta}"
    );
    assert!(
        !stale.exists(),
        "a cached 'already seeded' marker outlives the database it described"
    );
}

#[test]
fn migrating_a_selection_leaves_every_other_module_alone() {
    let (_dir, root) = two_module_workspace("bin/migration/up.ts");

    let output = talos(&root, &["migration:up", "--modules", "beta"]);

    assert!(output.status.success(), "{}", text(&output));
    assert!(
        calls(&root.join("alpha.log")).is_empty(),
        "a module left out of --modules is not migrated"
    );
    assert!(
        !calls(&root.join("beta.log")).is_empty(),
        "the selected module is migrated"
    );
}

#[cfg(unix)]
#[test]
fn dropping_with_a_selection_drops_everything_and_migrates_only_the_selection() {
    let (_dir, root) = two_module_workspace("bin/migration/up.ts");
    let stale = root.join("var/cache/migrations/alpha/20260812081730499.json");
    write(&stale, "{}\n");

    let (succeeded, shown) = talos_answering(
        &root,
        &["migration:up", "--drop", "--no-cache", "--modules=beta"],
        "y",
    );

    assert!(succeeded, "{shown}");
    assert!(
        shown.contains("only beta will be migrated again"),
        "the prompt says the selection does not narrow the drop: {shown}"
    );
    let beta = calls(&root.join("beta.log"));
    assert!(beta.contains("--drop"), "the selected module drops: {beta}");
    assert!(
        calls(&root.join("alpha.log")).is_empty(),
        "a module left out of --modules is not migrated"
    );
    assert!(
        !stale.exists(),
        "a module left out lost its tables, so its markers must not survive them"
    );
}

#[cfg(unix)]
#[test]
fn declining_the_drop_runs_nothing_and_keeps_the_cache() {
    // Enter alone takes the default, which has to be the harmless answer.
    for answer in ["n", "\r"] {
        let (_dir, root) = two_module_workspace("bin/migration/up.ts");
        let kept = root.join("var/cache/migrations/alpha/20260812081730499.json");
        write(&kept, "{}\n");

        let (succeeded, shown) = talos_answering(&root, &["migration:up", "--drop"], answer);

        assert!(!succeeded, "{shown}");
        assert!(shown.contains("Database not dropped"), "{shown}");
        assert!(calls(&root.join("alpha.log")).is_empty());
        assert!(calls(&root.join("beta.log")).is_empty());
        assert!(
            kept.exists(),
            "nothing was dropped, so the cache still holds"
        );
    }
}

#[test]
fn dropping_without_a_terminal_to_confirm_on_is_refused() {
    let (_dir, root) = two_module_workspace("bin/migration/up.ts");

    let output = talos(&root, &["migration:up", "--drop"]);

    assert!(!output.status.success(), "{}", text(&output));
    assert!(
        text(&output).contains("interactive terminal"),
        "{}",
        text(&output)
    );
    assert!(calls(&root.join("alpha.log")).is_empty());
    assert!(calls(&root.join("beta.log")).is_empty());
}

#[test]
fn an_excluded_module_is_left_alone_by_every_command() {
    for bin_path in [
        "bin/migration/up.ts",
        "bin/migration/down.ts",
        "bin/seed/run.ts",
    ] {
        let (_dir, root) = two_module_workspace(bin_path);
        let command = match bin_path {
            "bin/migration/up.ts" => "migration:up",
            "bin/migration/down.ts" => "migration:down",
            _ => "seed:run",
        };

        let output = talos(&root, &[command, "--exclude=alpha"]);

        assert!(output.status.success(), "{command}: {}", text(&output));
        assert!(
            calls(&root.join("alpha.log")).is_empty(),
            "{command} skips the excluded module"
        );
        assert!(
            !calls(&root.join("beta.log")).is_empty(),
            "{command} still runs every other module"
        );
    }
}

#[test]
fn exclude_wins_over_a_selection_naming_the_same_module() {
    let (_dir, root) = two_module_workspace("bin/migration/up.ts");

    let output = talos(
        &root,
        &["migration:up", "--modules=alpha,beta", "--exclude=beta"],
    );

    assert!(output.status.success(), "{}", text(&output));
    assert!(!calls(&root.join("alpha.log")).is_empty());
    assert!(
        calls(&root.join("beta.log")).is_empty(),
        "an excluded module stays out even when --modules names it"
    );
}

#[test]
fn excluding_every_selected_module_says_nothing_ran() {
    let (_dir, root) = two_module_workspace("bin/migration/up.ts");

    let output = talos(
        &root,
        &["migration:up", "--modules=alpha", "--exclude=alpha"],
    );

    assert!(output.status.success(), "{}", text(&output));
    assert!(
        text(&output).contains("excluding alpha"),
        "the exclusion is named back: {}",
        text(&output)
    );
    assert!(calls(&root.join("alpha.log")).is_empty());
}

#[test]
fn excluding_a_module_that_does_not_exist_is_warned_about() {
    let (_dir, root) = two_module_workspace("bin/seed/run.ts");

    let output = talos(&root, &["seed:run", "--exclude=alpah"]);

    assert!(output.status.success(), "{}", text(&output));
    assert!(
        text(&output).contains("--exclude names no module: alpah"),
        "a typo would otherwise run the module it meant to skip: {}",
        text(&output)
    );
    assert!(!calls(&root.join("alpha.log")).is_empty());
}

#[test]
fn dropping_seeds_keeps_the_cache_of_an_excluded_module() {
    let (_dir, root) = two_module_workspace("bin/seed/run.ts");
    let kept = root.join("var/cache/seeds/alpha/users.json");
    let dropped = root.join("var/cache/seeds/beta/users.json");
    write(&kept, "{}\n");
    write(&dropped, "{}\n");

    let output = talos(&root, &["seed:run", "--drop", "--exclude=alpha"]);

    assert!(output.status.success(), "{}", text(&output));
    assert!(
        !dropped.exists(),
        "the seeded module's markers go with the drop"
    );
    assert!(kept.exists(), "nothing re-seeded the excluded module");
    assert!(calls(&root.join("beta.log")).contains("--drop"));
}

#[cfg(unix)]
#[test]
fn dropping_with_an_exclusion_drops_everything_and_names_what_is_skipped() {
    let (_dir, root) = two_module_workspace("bin/migration/up.ts");
    let stale = root.join("var/cache/migrations/alpha/20260812081730499.json");
    write(&stale, "{}\n");

    let (succeeded, shown) =
        talos_answering(&root, &["migration:up", "--drop", "--exclude=alpha"], "y");

    assert!(succeeded, "{shown}");
    assert!(
        shown.contains("alpha will not be migrated again"),
        "the prompt says the exclusion does not narrow the drop: {shown}"
    );
    assert!(calls(&root.join("alpha.log")).is_empty());
    assert!(
        calls(&root.join("beta.log")).contains("--drop"),
        "the first module that runs is the one that drops"
    );
    assert!(
        !stale.exists(),
        "the excluded module lost its tables, so its markers must not survive them"
    );
}

#[test]
fn rolling_back_a_selection_leaves_every_other_module_alone() {
    let (_dir, root) = two_module_workspace("bin/migration/down.ts");

    let output = talos(&root, &["migration:down", "--packages", "alpha"]);

    assert!(output.status.success(), "{}", text(&output));
    assert!(
        !calls(&root.join("alpha.log")).is_empty(),
        "--packages is an alias for --modules"
    );
    assert!(
        calls(&root.join("beta.log")).is_empty(),
        "a module left out of the selection is not rolled back"
    );
}

#[test]
fn seeding_a_selection_leaves_every_other_module_alone() {
    let (_dir, root) = two_module_workspace("bin/seed/run.ts");

    let output = talos(&root, &["seed:run", "--modules", "beta"]);

    assert!(output.status.success(), "{}", text(&output));
    assert!(
        calls(&root.join("alpha.log")).is_empty(),
        "a module left out of --modules is not seeded"
    );
    assert!(
        !calls(&root.join("beta.log")).is_empty(),
        "the selected module is seeded"
    );
}

#[test]
fn packages_selects_the_same_modules_modules_does() {
    let (_dir, root) = two_module_workspace("bin/seed/run.ts");

    let output = talos(&root, &["seed:run", "--packages", "alpha"]);

    assert!(output.status.success(), "{}", text(&output));
    assert!(
        !calls(&root.join("alpha.log")).is_empty(),
        "--packages is an alias for --modules"
    );
    assert!(calls(&root.join("beta.log")).is_empty());
}

#[test]
fn dropping_a_selection_keeps_the_cache_of_the_modules_it_left_out() {
    let (_dir, root) = two_module_workspace("bin/seed/run.ts");
    let kept = root.join("var/cache/seeds/beta/users.json");
    let dropped = root.join("var/cache/seeds/alpha/users.json");
    write(&kept, "{}\n");
    write(&dropped, "{}\n");

    let output = talos(&root, &["seed:run", "--drop", "--modules", "alpha"]);

    assert!(output.status.success(), "{}", text(&output));
    assert!(
        !dropped.exists(),
        "the selected module's 'already seeded' markers go with the drop"
    );
    assert!(
        kept.exists(),
        "nothing dropped the data a module outside the selection seeded"
    );
}

#[test]
fn seeding_a_selection_matching_nothing_says_so_and_succeeds() {
    let (_dir, root) = two_module_workspace("bin/seed/run.ts");

    let output = talos(&root, &["seed:run", "--modules", "gamma"]);

    assert!(output.status.success(), "{}", text(&output));
    assert!(
        text(&output).contains("gamma"),
        "the selection that matched nothing is named back: {}",
        text(&output)
    );
}

#[test]
fn migration_down_runs_the_other_entry_point() {
    let (_dir, root, _log) = workspace();
    fs::remove_file(root.join("modules/user/bin/migration/up.ts")).expect("drop the up script");

    let output = talos(&root, &["migration:down"]);

    assert!(output.status.success(), "{}", text(&output));
}

#[test]
fn seed_run_carries_the_environment_it_was_given() {
    let (_dir, root, log) = workspace();
    write(
        &root.join("modules/user/bin/seed/run.ts"),
        &format!(
            "await Bun.write({:?}, `${{process.env.APP_ENV}} ${{process.argv.slice(2).join(\" \")}}\\n`);\n",
            log.to_string_lossy()
        ),
    );

    let output = talos(&root, &["seed:run", "--env=staging", "--drop"]);

    assert!(output.status.success(), "{}", text(&output));
    let recorded = calls(&log);
    assert!(recorded.starts_with("staging"), "{recorded}");
    assert!(recorded.contains("--drop"), "{recorded}");
}

#[test]
fn a_workspace_with_no_module_carrying_the_script_says_so_rather_than_failing() {
    let dir = tempfile::tempdir().expect("create temp dir");
    write(
        &dir.path().join("package.json"),
        "{ \"name\": \"scratch\" }\n",
    );

    let output = talos(dir.path(), &["seed:run"]);

    assert!(output.status.success(), "{}", text(&output));
    assert!(
        text(&output).contains("No module found"),
        "{}",
        text(&output)
    );
}

#[test]
fn a_module_without_a_manifest_is_skipped() {
    let (_dir, root, _log) = workspace();
    fs::remove_file(root.join("modules/user/package.json")).expect("drop the manifest");

    let output = talos(&root, &["seed:run"]);

    assert!(
        text(&output).contains("No module found"),
        "{}",
        text(&output)
    );
}

#[test]
fn a_script_that_fails_ends_the_run_non_zero() {
    let (_dir, root, _log) = workspace();
    write(
        &root.join("modules/user/bin/seed/run.ts"),
        "console.error(\"the seed blew up\");\nprocess.exit(1);\n",
    );

    let output = talos(&root, &["seed:run"]);

    assert!(!output.status.success());
}

#[test]
fn a_scripts_output_is_streamed_as_it_runs_and_replayed_by_logs() {
    let (_dir, root, _log) = workspace();
    write(
        &root.join("modules/user/bin/seed/run.ts"),
        "console.error(\"the seed blew up\");\nprocess.exit(1);\n",
    );

    let streamed = talos(&root, &["seed:run"]);
    let logged = talos(&root, &["seed:run", "--logs"]);

    assert!(
        text(&streamed).contains("the seed blew up"),
        "every line a script prints is streamed under its module: {}",
        text(&streamed)
    );
    assert!(
        text(&streamed).contains("modules/user"),
        "a streamed line names the module that printed it: {}",
        text(&streamed)
    );
    assert!(
        text(&logged).contains("the seed blew up"),
        "--logs replays what the script printed: {}",
        text(&logged)
    );
}

#[test]
fn each_line_of_a_module_is_streamed_on_its_own_row() {
    let (_dir, root, _log) = workspace();
    write(
        &root.join("modules/user/bin/seed/run.ts"),
        "console.log(\"\\u2714 UserSeed  12ms\");\nconsole.log(\"\\u2714 RoleSeed  3ms\");\n",
    );

    let output = talos(&root, &["seed:run"]);
    let printed = text(&output);

    let streamed: Vec<&str> = printed
        .lines()
        .filter(|line| line.contains("UserSeed") || line.contains("RoleSeed"))
        .collect();

    assert_eq!(streamed.len(), 2, "{printed}");
    assert!(streamed[0].contains("UserSeed"), "{printed}");
    assert!(streamed[1].contains("RoleSeed"), "{printed}");
}

// ---------------------------------------------------------------------------
// command:run
// ---------------------------------------------------------------------------

#[test]
fn a_command_is_run_by_the_module_that_declares_it() {
    let (_dir, root, log) = workspace();

    let output = talos(&root, &["command:run", "--name=sync:users"]);

    assert!(output.status.success(), "{}", text(&output));
    assert!(calls(&log).contains("sync:users"), "{}", calls(&log));
}

#[test]
fn extra_arguments_are_handed_to_the_command_untouched() {
    let (_dir, root, log) = workspace();

    // The trailing arguments have to come last, so `--cwd` is placed by hand.
    let cwd = format!("--cwd={}", root.display());
    Command::new(env!("CARGO_BIN_EXE_talos"))
        .args([
            "command:run",
            "--name=sync:users",
            &cwd,
            "--",
            "--force",
            "42",
        ])
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .output()
        .expect("the talos binary should run");

    let recorded = calls(&log);
    assert!(recorded.contains("--force"), "{recorded}");
    assert!(recorded.contains("42"), "{recorded}");
}

#[test]
fn a_command_no_module_declares_is_reported() {
    let (_dir, root, _log) = workspace();

    let output = talos(&root, &["command:run", "--name=nope:nope"]);

    assert!(!output.status.success());
    assert!(text(&output).contains("nope:nope"), "{}", text(&output));
}

#[test]
fn command_run_without_a_name_says_how_to_call_it() {
    let (_dir, root, _log) = workspace();

    let output = talos(&root, &["command:run"]);

    assert!(!output.status.success());
    assert!(
        text(&output).contains("command:run --name"),
        "{}",
        text(&output)
    );
}

#[test]
fn command_run_in_a_workspace_with_no_modules_directory_says_so() {
    let dir = tempfile::tempdir().expect("create temp dir");

    let output = talos(dir.path(), &["command:run", "--name=sync:users"]);

    assert!(text(&output).contains("sync:users"), "{}", text(&output));
}
