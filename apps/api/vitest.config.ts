import { configDefaults, defineConfig } from "vitest/config";

// Compiled output (dist/) contains copies of tests; never run them, so totals count each test once.
export default defineConfig({ test: { exclude: [...configDefaults.exclude, "dist/**"] } });
