import { defineConfig } from "vitest/config";

// The upgrade tests build a fresh database file per shipped migration level. Each takes ~0.2 s locally, but on a
// loaded Windows CI runner (new files scanned on creation) one has taken 7 s: Vitest's 5 s default is too tight.
export default defineConfig({ test: { testTimeout: 20_000 } });
