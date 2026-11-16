const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const testsDir = path.resolve(__dirname, "..", ".test-dist", "tests");
const files = fs
  .readdirSync(testsDir)
  .filter((f) => f.endsWith(".test.js"))
  .sort()
  .map((f) => path.join(testsDir, f));

const res = spawnSync(
  process.execPath,
  ["--require", path.join(__dirname, "register-alias.cjs"), "--test", ...files],
  { stdio: "inherit" }
);
process.exit(res.status ?? 1);
