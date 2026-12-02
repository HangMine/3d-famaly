import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const local = join(
  root,
  ".venv",
  process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
);
const python = existsSync(local) ? local : process.env.PYTHON || "python";
const tests = process.argv.includes("--test");
if (!tests && !existsSync(join(root, "dist/index.html"))) {
  const { build } = await import("vite");
  await build({ root });
}
const args = tests
  ? ["-m", "unittest", "discover", "-s", "tests"]
  : [
      "-m",
      "uvicorn",
      "server.app:app",
      "--host",
      process.env.HOST || "127.0.0.1",
      "--port",
      process.env.PORT || "4386",
      "--no-access-log",
    ];
const proc = spawn(python, args, { cwd: root, stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => proc.kill(signal));
proc.on("exit", (code) => process.exit(code ?? 1));
proc.on("error", (error) => {
  console.error(error.message);
  process.exit(1);
});
