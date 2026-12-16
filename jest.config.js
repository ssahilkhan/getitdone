/** @type {import('jest').Config} */
module.exports = {
  preset: "ts-jest",
  jestConfigPath: "jest.config.js",
  testEnvironment: "jsdom",
  setupFilesAfterEnv: ["<rootDir>/src/__tests__/setup-tests.ts"],
  moduleNameMapper: {
    // Handle CSS imports
    "^(.+\\.(css|less|sass|scss))$": "<rootDir>/__tests__/styleMock.js",
    // Handle file imports
    "^(.+\\.(png|jpe?g|gif|webp|svg)$)": "<rootDir>/__tests__/fileMock.js",
  },
  moduleDirectories: ["node_modules", "src"],
  roots: ["<rootDir>/src"],
  transform: {
    "^.+\\.tsx?$": [
      "ts-jest",
      {
        tsconfig: "tsconfig.json",
        isolatedModules: true,
        diagnostics: false,
      },
    ],
  },
  testMatch: [
    "<rootDir>/src**/?(*.)+(spec|test).[tj]s?(x)",
    "<rootDir>/src**/__tests__/**/*.(ts|tsx)",
  ],
  collectCoverageFrom: [
    "src/**/*.{ts,tsx}",
    "!src/**/__tests__/**",
    "!src/app/**",
    "!src/lib/crypto-service.ts",
  ],
  testPathIgnorePatterns: ["node_modules", ".next"],
};