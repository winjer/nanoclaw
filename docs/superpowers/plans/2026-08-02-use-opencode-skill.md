# /use-opencode Skill Packaging — Plan 3

**Goal:** Package Plans 1+2 + Task 7's live-switch fixes into a re-runnable skill (`/use-opencode`) that an operator applies once and re-applies after `/update-nanoclaw` reverts the changes.

**Architecture:** The skill ships new files as cargo + encodes edits as `nc:` directive fences. It's a superset of `/add-codex`'s pattern — copy provider files from `origin/providers`, copy local cargo files, append barrel imports, json-merge the CLI manifest, apply host-side port edits (delete claude modules, rewire consumers), delete Anthropic scripts, update docs. The skill is idempotent — every step has a pre-flight skip.

**Phases (3 tasks):**
1. **Cargo + SKILL.md structure** — create the skill directory, copy the 15 new files as cargo, write the SKILL.md with the `nc:copy`/`nc:append`/`nc:json-merge`/`nc:run` directive fences for the mechanical steps.
2. **Host-side port directives** — encode the 6-file rewiring + 5-file deletion + auto.ts edits as `nc:run` directives (sed/git-rm style).
3. **Verify + lint** — run the skill-directives lint, apply the skill on a fresh-state simulation (or verify the live tree matches post-skill), commit.

