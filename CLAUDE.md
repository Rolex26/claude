# MediKiosk project rules

## Comments

Write **new** code with no comments. Add one only when a line cannot be understood
without it — a non-obvious security constraint, a library quirk, or a rule whose
violation would be invisible in the code. When that happens, one or two short
lines. Never a file-header rationale block.

**Forward-only.** Do not strip or trim comments from code that already exists.
The older files carry long JSDoc headers; leave them alone, and do not match them
in new code either. When editing an existing file, the rule governs the lines you
write, not the ones already there — except that a comment stating something now
false gets corrected, because that is a factual fix, not a style sweep.

Design rationale belongs in the reply, the README, or `docs/`.

@AGENTS.md
