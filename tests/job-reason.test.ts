import { expect, test } from "bun:test"
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { programMissing, scriptNotSent } from "../src/compute/before-job"
import { endedWellWith, failureReason, programOf } from "../src/compute/reason"
import type { ComputeJob } from "../src/compute/types"

test("a failed job's reason is the last thing its program wrote, not the exit code or Rogue Scientist's own lines", () => {
  const log = "Starting terra-delete-large on local.\nTraceback (most recent call last):\n  File \"x.py\", line 1, in <module>\n    import numba\nModuleNotFoundError: No module named 'numba'\nCommand exited with code 1.\n"
  expect(failureReason("Command exited with code 1.", log)).toBe("ModuleNotFoundError: No module named 'numba'")
  // Rogue Scientist's list of outputs that were not written follows the cause in the log, and is not the cause
  expect(failureReason("Command exited with code 1.", "Starting a on local.\nstitch.sh: line 4: ROGUESCIENTIST_JOB_ID: unbound variable\nCould not retrieve requested artifacts:\nreceipt.json: the job did not write this file\nsides.json: the job did not write this file\nCommand exited with code 1.\n")).toBe("stitch.sh: line 4: ROGUESCIENTIST_JOB_ID: unbound variable")
  // a job on another machine has no error of Rogue Scientist's: its last line is the reason, and Rogue Scientist's line on inputs is not
  expect(failureReason(undefined, "Starting a on kaggle.\nThat machine has only the files this job named as inputs (a.py).\nTypeError: can only concatenate str\n")).toBe("TypeError: can only concatenate str")
  expect(failureReason(undefined, "Starting a on kaggle.\nThat machine has none of the project's files: this job named no inputs.\n")).toBeUndefined()
})

test("a job that was killed (exit 137) is said as killed, with the last line it wrote before, not that line alone", () => {
  // a container killed for its memory on a benchmark night read as nothing at all (2026-12-15)
  expect(failureReason("Command exited with code 137.", "Starting train on local.\nepoch 3/40 loss 0.412\nCommand exited with code 137.\n")).toBe("Killed (exit 137): something outside the program ended it, the system or Docker, most often for its memory. The last line it wrote before: epoch 3/40 loss 0.412")
  expect(failureReason("Command exited with code 137.", "Starting train on local.\n")).toBe("Killed (exit 137): something outside the program ended it, the system or Docker, most often for its memory, before it wrote anything.")
  expect(failureReason("Command exited with code 1.", "Starting train on local.\nepoch 3/40\n")).toBe("epoch 3/40")
})

test("Rogue Scientist's own reason stands as it is, and a program that wrote nothing is said to have written nothing", () => {
  expect(failureReason('"python" is not a program on this computer. It has python3 (/usr/bin/python3).', "Starting a on local.\n")).toBe('"python" is not a program on this computer. It has python3 (/usr/bin/python3).')
  expect(failureReason("Command exited with code 3.", "Starting a on local.\nCommand exited with code 3.\n")).toBe("Command exited with code 3, and the program wrote nothing.")
})

test("a program that is not on this computer is named before the job starts, with the versions of it that are here", () => {
  const bin = mkdtempSync(join(tmpdir(), "roguescientist-bin-")), project = mkdtempSync(join(tmpdir(), "roguescientist-project-"))
  for (const name of ["tool3", "tool3.12", "tool3-config", "other"]) { writeFileSync(join(bin, name), "#!/bin/sh\n"); chmodSync(join(bin, name), 0o755) }
  expect(programMissing("tool", project, false, bin)).toBe(`"tool" is not a program on this computer. It has tool3 (${join(bin, "tool3")}), tool3.12 (${join(bin, "tool3.12")}).`)
  expect(programMissing("nothing-like-it", project, false, bin)).toBe('"nothing-like-it" is not a program on this computer.')
  expect(programMissing("other", project, false, bin)).toBeUndefined()
  // a program named by a path: looked for in the project, unless the job runs in a copy of its inputs
  expect(programMissing(".venv/bin/python", project, false, bin)).toBe(`".venv/bin/python" is not a file in the project directory (${project}).`)
  expect(programMissing(".venv/bin/python", project, true, bin)).toBeUndefined()
  expect(programMissing(join(bin, "other"), project, false, bin)).toBeUndefined()
})

test("the script a job on another machine starts is asked for as an input, and no other word of the command is", () => {
  const project = mkdtempSync(join(tmpdir(), "roguescientist-project-"))
  mkdirSync(join(project, "pack")); writeFileSync(join(project, "pack/rows.py"), ""); writeFileSync(join(project, "out.csv"), "")
  expect(scriptNotSent(["python3", "pack/rows.py"], project, [])).toBe("pack/rows.py")
  expect(scriptNotSent(["python3", "-u", "./pack/rows.py", "out.csv"], project, ["data.csv"])).toBe("pack/rows.py")
  expect(scriptNotSent(["python3", "pack/rows.py"], project, ["pack/rows.py"])).toBeUndefined()
  expect(scriptNotSent(["python3", "pack/rows.py"], project, ["pack"])).toBeUndefined()
  // a file the job may write, a module, code in the command: none of these is held back
  expect(scriptNotSent(["python3", "pack/new.py", "out.csv"], project, [])).toBeUndefined()
  expect(scriptNotSent(["python3", "-c", "print(1)", "out.csv"], project, [])).toBeUndefined()
  expect(scriptNotSent(["true"], project, [])).toBeUndefined()
})

test("a failed job on this computer is told which programs the project's jobs ended well with", () => {
  const project = "/work/squares"
  const job = (id: string, status: ComputeJob["status"], argv: string[], more: Partial<ComputeJob> = {}) => ({ id, status, argv, project, provider: "local", inputs: [], outputs: [], name: id, runtimeId: "local", createdAt: 0, metricsPath: "", logPath: "", outputDir: "", ...more }) as ComputeJob
  const done = [job("a", "completed", ["python3", "opt.py"]), job("b", "completed", ["python3", "opt.py", "2"]), job("c", "completed", ["/work/squares/.venv/bin/python", "check.py"]),
    job("d", "completed", ["sh", "-c", "python3 x.py"]), job("e", "failed", ["ruby", "x.rb"]), job("f", "completed", ["julia", "x.jl"], { project: "/work/other" }), job("g", "completed", ["python3", "x.py"], { provider: "kaggle" })]
  const failed = job("z", "failed", ["/usr/bin/env", "PYTHONPATH=deps", ".venv/bin/python", "delete.py"])
  expect(endedWellWith(failed, [...done, failed])).toBe("Jobs of this project that ended well on this computer were started with python3 (2 jobs), .venv/bin/python (1 job). This one was started with .venv/bin/python.")
  // nothing to say when no other program ran well here
  expect(endedWellWith(job("y", "failed", ["python3", "new.py"]), done.filter(one => one.argv[0] === "python3"))).toBeUndefined()
  expect(programOf(["bash", "-c", "x"], project)).toBeUndefined()
  // and the line is Rogue Scientist's own: it is not taken for the program's last word
  expect(failureReason("Command exited with code 1.", "ModuleNotFoundError: No module named 'numba'\nCommand exited with code 1.\nJobs of this project that ended well on this computer were started with python3 (2 jobs). This one was started with .venv/bin/python.\n")).toBe("ModuleNotFoundError: No module named 'numba'")
})
