import { defineConfig, type ViteUserConfig } from "vitest/config";

export default defineConfig({
    test: {
        environment: "node",
        include: ["test/*.ts", "**/*.spec.ts"],
    },
}) as ViteUserConfig;
