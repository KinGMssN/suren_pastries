import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { platform } from "node:os";

const windows = platform() === "win32";
const localPython = resolve(windows ? ".venv/Scripts/python.exe" : ".venv/bin/python");
const candidates = [];

if (process.env.PYTHON) candidates.push([process.env.PYTHON, []]);
if (existsSync(localPython)) candidates.push([localPython, []]);
if (windows) candidates.push(["py", ["-3"]], ["python", []]);
else candidates.push(["python3", []], ["python", []]);

for (const [command, args] of candidates) {
  const result = spawnSync(command, [...args, "scripts/build_pages.py"], {
    cwd: process.cwd(),
    stdio: "inherit",
  });
  if (result.error?.code === "ENOENT") continue;
  if (result.error) {
    process.stderr.write(`${result.error.message}\n`);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

process.stderr.write("Python 3 was not found. Create .venv and install requirements.txt, then retry.\n");
process.exit(1);
