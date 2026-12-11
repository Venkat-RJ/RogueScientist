# Security

Rogue Scientist runs AI agents on your computer. A new home starts in
`allow-all`: agents edit files, run shell commands and start sub agents
without asking, with your user account's access. Read
[Permission modes](docs/configuration.md#permission-modes) before you run
it on work you cannot lose, and choose `ask` there if you want every
action shown to you first.

## Reporting a vulnerability

Report it in private, through "Report a vulnerability" under the Security
tab of this repository. Do not open a public issue for it.

Say what you did, what happened and what it lets someone do. A report is
answered as soon as it is read. Leave out keys and tokens: say where one
was exposed, never the value.

## What counts

- A way for a project's files, a model's reply or a job's output to make
  Rogue Scientist run something the permission mode in force does not allow.
- A key, token or sign-in of yours written to a place it should not be: a
  log, a capture, the database, a job sent to another machine.
- A write to another program's files. Rogue Scientist reads the histories of
  Claude Code, Codex and others and must never change them.
- A job sent to a machine that costs money without your agreement.

What an agent does inside `allow-all` is not a vulnerability by itself:
that mode allows it.
