import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { backup, doctor, restore, start } from "./commands";
import { parseArgs, resolveSettings, type Context } from "./context";
import pkg from "../package.json" with { type: "json" };

export const HELP = `buddy — memory, map and mission control for your coding agents

Usage: buddy <command> [options]

Commands
  start            Run Buddy in this terminal and open it in the browser
  doctor           Check the installation and what is connected
  backup           Save a copy of Buddy's database
  restore <file>   Replace Buddy's database with a backup (Buddy must be stopped)
  help             Show this message

Options
  --port <n>       The port Buddy listens on (default 47321, or BUDDY_PORT)
  --data-dir <dir> Where Buddy keeps its data (or BUDDY_DATA_DIR)
  --no-open        With start: don't open the browser
  --yes, -y        With restore: don't ask for confirmation
  --version, -v    Show the version
`;

export function createContext(): Context {
  return {
    env: process.env,
    out: (line) => console.log(line),
    err: (line) => console.error(line),
    confirm: async (question) => {
      if (!process.stdin.isTTY) return false; // never agree on someone's behalf when nobody can answer
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try {
        return /^y(es)?$/i.test((await rl.question(`${question} [y/N] `)).trim());
      } finally {
        rl.close();
      }
    },
    fetch: globalThis.fetch,
    now: () => new Date(),
  };
}

/** Runs the command line. Returns the process exit code. */
export async function main(argv: string[], ctx: Context = createContext(), version = "0.0.0"): Promise<number> {
  const parsed = parseArgs(argv);
  if (parsed.errors.length > 0) {
    for (const e of parsed.errors) ctx.err(e);
    ctx.err("Run `buddy help` for usage.");
    return 2;
  }
  if (parsed.flags.version) {
    ctx.out(version);
    return 0;
  }
  if (parsed.flags.help || parsed.command === null || parsed.command === "help") {
    ctx.out(HELP.trimEnd());
    return parsed.command === null && !parsed.flags.help ? 2 : 0;
  }

  const r = resolveSettings(parsed.flags, ctx.env);
  switch (parsed.command) {
    case "start":
      return start(ctx, r, parsed.flags.noOpen);
    case "doctor":
      return doctor(ctx, r);
    case "backup":
      return backup(ctx, r);
    case "restore":
      return restore(ctx, r, parsed.args[0], parsed.flags.yes);
    default:
      ctx.err(`Unknown command "${parsed.command}".`);
      ctx.err("Run `buddy help` for usage.");
      return 2;
  }
}

// Run only when started as a program, not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await main(process.argv.slice(2), createContext(), pkg.version));
}
