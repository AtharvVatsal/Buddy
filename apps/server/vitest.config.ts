import { defineConfig } from "vitest/config";

// Many server tests build real Git repositories and run git dozens of times each. When the whole workspace runs its
// tests in parallel (and Windows is slow to start processes), Vitest's 5 s default is too tight for them.
export default defineConfig({ test: { testTimeout: 20_000 } });
