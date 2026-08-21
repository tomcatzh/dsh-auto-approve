# Threat Model

`dsh-auto-approve` is a review layer, not a replacement for the DSH sandbox. Its `Auto Approve` preset keeps the official `workspace-write` sandbox and asks an independent configured model to review approval requests that would otherwise require a human.

## Security properties

- Only the explicit `auto-approve` permission preset activates the reviewer. Other presets continue through the normal DSH approval path.
- The first valid reviewer verdict is strict JSON containing exactly `decision` and `reason`.
- `allow` grants one request, `deny` rejects it, and `ask` routes it to the normal human approval UI.
- An empty reviewer list, disabled configuration, invalid output, timeout, tool-loop failure, unavailable model, or unavailable context routes to human approval.
- Reviewer shell commands are confined to the DSH read-only filesystem sandbox. On macOS, an additional sandbox rule denies network access; if full enforcement is unavailable, tool execution fails.
- Reviewer tools are limited to read-only command execution, process polling/input, and local raster-image inspection.
- The in-memory audit keeps at most 50 entries and redacts common credential forms before retaining a bounded reason string.

## Explicit non-goals and residual risk

- Model review is heuristic. A model can misunderstand intent or approve a harmful request that still fits inside `workspace-write`.
- Read access can expose workspace content to the configured reviewer provider. Choose providers and models whose data policy you accept.
- Audit redaction is best-effort pattern matching, not a proof that arbitrary secrets cannot appear.
- Reviewer command network denial is currently implemented for macOS. On unsupported hosts, commands fail and the approval falls back to a human.
- This plugin does not make `danger-full-access` safe and does not alter that preset.

For the detailed implementation, see `src/reviewer.ts`, `src/reviewer-tools.ts`, `src/decision.ts`, and the security tests.
