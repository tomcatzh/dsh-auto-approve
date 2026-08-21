# Contributing

Security behavior should be explicit, testable, and fail toward human review.

1. Add or update tests for approval routing, strict output parsing, and reviewer-tool confinement.
2. Do not broaden reviewer tools or expose write/network access without a threat-model update and focused security tests.
3. Run `pnpm check` before opening a pull request.
4. On macOS, run the optional real-sandbox test with `DSH_RUNTIME_NODE_MODULES` pointing at a complete DSH runtime dependency tree.
