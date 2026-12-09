module.exports = { preset: 'ts-jest', testEnvironment: 'node', testMatch: ['**/src/**/*.test.ts'], moduleNameMapper: { '^@barber/(.*)$': '<rootDir>/../$1/src' } };
