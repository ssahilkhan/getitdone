/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: "node",
  roots: ["<rootDir>/src"],
  moduleNameMapper: { "^@/(.*)$": "<rootDir>/src/$1" },
  transform: {
    "^.+\\.tsx?$": [
      "ts-jest",
      { tsconfig: { jsx: "react-jsx", module: "commonjs", esModuleInterop: true, target: "es2022", strict: true }, diagnostics: false, isolatedModules: true },
    ],
  },
  testMatch: ["<rootDir>/src/**/*.test.ts"],
};
