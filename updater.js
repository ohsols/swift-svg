#!/usr/bin/env node
/**
 * Syncs the latest main branch of ohsols/dev.swift into this repository.
 *
 * Required environment variables:
 *   SOURCE_REPO_TOKEN  GitHub token with read access to ohsols/dev.swift
 *   TARGET_REPO_TOKEN  GitHub token with write access to ohsols/swift-svg
 *
 * Run: node updater.js
 *
 * The source repository is never modified. This script copies its working tree
 * into swift-svg and leaves updater.js in place.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const SOURCE = "ohsols/dev.swift";
const TARGET = "ohsols/swift-svg";
const BRANCH = "main";
const sourceToken = process.env.SOURCE_REPO_TOKEN;
const targetToken = process.env.TARGET_REPO_TOKEN;

if (!sourceToken || !targetToken) {
  console.error("Set SOURCE_REPO_TOKEN and TARGET_REPO_TOKEN before running updater.js.");
  process.exit(1);
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "swift-svg-update-"));
const sourceDir = path.join(temp, "source");
const targetDir = path.join(temp, "target");

function git(args, cwd) {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: process.env
  });
  if (result.status !== 0) {
    throw new Error("A Git operation failed. Check Git installation, token permissions, and branch access.");
  }
  return result.stdout.trim();
}

function authUrl(repository, token) {
  return "https://x-access-token:" + encodeURIComponent(token) +
    "@github.com/" + repository + ".git";
}

try {
  git(["clone", "--depth", "1", "--branch", BRANCH, authUrl(SOURCE, sourceToken), sourceDir], temp);
  git(["clone", "--depth", "1", "--branch", BRANCH, authUrl(TARGET, targetToken), targetDir], temp);

  // Never publish readable client source or the obfuscator to this (public) repo.
  // build/pages.mjs is the one exception: `npm run build` needs it, and it only copies files into dist/.
  const EXCLUDE = new Set(["src", "build"]);
  const KEEP = new Set([path.join("build", "pages.mjs")]);
  fs.cpSync(sourceDir, targetDir, {
    recursive: true,
    force: true,
    filter: (sourcePath) => {
      if (path.basename(sourcePath) === ".git") return false;
      const rel = path.relative(sourceDir, sourcePath);
      if (rel === "build" || KEEP.has(rel)) return true;
      const top = rel.split(path.sep)[0];
      return !EXCLUDE.has(top);
    }
  });
  // Drop them from the target too, in case an earlier sync committed them (keeping only build/pages.mjs).
  for (const dir of EXCLUDE) {
    const full = path.join(targetDir, dir);
    if (!fs.existsSync(full)) continue;
    for (const name of fs.readdirSync(full)) {
      if (!KEEP.has(path.join(dir, name))) fs.rmSync(path.join(full, name), { recursive: true, force: true });
    }
    if (!fs.readdirSync(full).length) fs.rmSync(full, { recursive: true, force: true });
  }

  git(["add", "-A"], targetDir);
  const changes = git(["status", "--porcelain"], targetDir);
  if (!changes) {
    console.log("swift-svg is already up to date.");
  } else {
    git(["-c", "user.name=swift-svg-updater", "-c", "user.email=actions@users.noreply.github.com",
      "commit", "-m", "chore: sync from ohsols/dev.swift"], targetDir);
    git(["push", "origin", BRANCH], targetDir);
    console.log("Updated ohsols/swift-svg from ohsols/dev.swift.");
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
