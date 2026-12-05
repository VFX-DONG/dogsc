#!/usr/bin/env node
/**
 * Unified verification runner for DogSC Windows.
 *
 * Modes:
 *   --tests-only       Run all tests/*.mjs (excluding runtime-formats.mjs unless --include-runtime)
 *   --fast             Run tsc --noEmit + JS/TS tests (skips Rust compilation and scene-parity)
 *   (default)          Run build + all tests/*.mjs + dogsc-core tests + src-tauri check
 *   --with-media       Also run dogsc-gpu and dogsc-media cargo tests (and src-tauri --lib)
 *   --include-runtime  Also run tests/runtime-formats.mjs
 *   --filter <substr>  Only run tests/*.mjs whose filename contains <substr>
 */
import { readdirSync } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const flagValue = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};

const testsOnly = has("--tests-only");
const fast = has("--fast");
const withMedia = has("--with-media");
const includeRuntime = has("--include-runtime");
const filter = flagValue("--filter") ?? "";

const isWindows = process.platform === "win32";
const npmCmd = isWindows ? "npm.cmd" : "npm";
const npxCmd = isWindows ? "npx.cmd" : "npx";

function runCommand(command, commandArgs, label) {
  const started = Date.now();
  const useCmdShim = isWindows && command.endsWith(".cmd");
  const actualCmd = useCmdShim ? "cmd.exe" : command;
  const actualArgs = useCmdShim ? ["/d", "/s", "/c", command, ...commandArgs] : commandArgs;
  return new Promise((resolve) => {
    const child = spawn(actualCmd, actualArgs, {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("close", (code) => {
      resolve({
        label,
        ok: code === 0,
        code: code ?? 1,
        ms: Date.now() - started,
        stdout,
        stderr,
      });
    });
    child.on("error", (err) => {
      resolve({
        label,
        ok: false,
        code: 1,
        ms: Date.now() - started,
        stdout,
        stderr: `${stderr}\n${err.message}`,
      });
    });
  });
}

function listJsTests() {
  const dir = path.join(root, "tests");
  return readdirSync(dir)
    .filter((name) => name.endsWith(".mjs"))
    .filter((name) => includeRuntime || name !== "runtime-formats.mjs")
    .filter((name) => !fast || name !== "scene-parity.mjs")
    .filter((name) => !filter || name.includes(filter))
    .sort();
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function next() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index]);
    }
  }
  const count = Math.min(concurrency, Math.max(1, items.length));
  await Promise.all(Array.from({ length: count }, next));
  return results;
}

function printFailure(result) {
  console.error(`\n--- FAIL: ${result.label} (exit ${result.code}, ${result.ms}ms) ---`);
  if (result.stdout.trim()) console.error(result.stdout.trimEnd());
  if (result.stderr.trim()) console.error(result.stderr.trimEnd());
}

async function main() {
  const overallStart = Date.now();
  const failures = [];
  let passedCount = 0;

  const record = (result) => {
    if (result.ok) {
      passedCount++;
      console.log(`PASS [${String(result.ms).padStart(5)}ms] ${result.label}`);
    } else {
      failures.push(result);
      console.error(`FAIL [${String(result.ms).padStart(5)}ms] ${result.label}`);
    }
  };

  if (!testsOnly) {
    if (fast) {
      record(await runCommand(npxCmd, ["tsc", "--noEmit"], "tsc --noEmit"));
    } else {
      record(await runCommand(npmCmd, ["run", "build"], "npm run build"));
    }
  }

  const jsTests = listJsTests();
  const cargoTests = jsTests.filter((name) => name === "scene-parity.mjs");
  const pureJsTests = jsTests.filter((name) => name !== "scene-parity.mjs");

  const jsResults = await runPool(pureJsTests, 4, (name) =>
    runCommand(process.execPath, [path.join("tests", name)], `tests/${name}`),
  );
  for (const result of jsResults) record(result);

  for (const name of cargoTests) {
    record(await runCommand(process.execPath, [path.join("tests", name)], `tests/${name}`));
  }

  if (!testsOnly && !fast) {
    record(
      await runCommand(
        "cargo",
        ["test", "--locked", "--manifest-path", "crates/dogsc-core/Cargo.toml"],
        "cargo test dogsc-core",
      ),
    );
    if (withMedia) {
      record(
        await runCommand(
          "cargo",
          ["test", "--locked", "--manifest-path", "crates/dogsc-gpu/Cargo.toml"],
          "cargo test dogsc-gpu",
        ),
      );
      record(
        await runCommand(
          "cargo",
          ["test", "--locked", "--manifest-path", "crates/dogsc-media/Cargo.toml"],
          "cargo test dogsc-media",
        ),
      );
      record(
        await runCommand(
          "cargo",
          ["test", "--locked", "--manifest-path", "src-tauri/Cargo.toml", "--lib"],
          "cargo test src-tauri --lib",
        ),
      );
    } else {
      record(
        await runCommand(
          "cargo",
          ["check", "--locked", "--manifest-path", "src-tauri/Cargo.toml"],
          "cargo check src-tauri",
        ),
      );
    }
  }

  for (const failure of failures) printFailure(failure);

  const elapsed = ((Date.now() - overallStart) / 1000).toFixed(2);
  console.log(
    `\nSummary: ${passedCount} passed, ${failures.length} failed (${elapsed}s)`,
  );
  process.exit(failures.length > 0 ? 1 : 0);
}

main();
