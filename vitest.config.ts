import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        environment: "node",
        // Tests check that compiled queries do not keep documents in memory.
        execArgv: ["--expose-gc"],
        include: ["test/*.ts", "**/*.spec.ts"],
    },
});
