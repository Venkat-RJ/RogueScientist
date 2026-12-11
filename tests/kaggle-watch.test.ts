import { expect, test } from "bun:test"
import { progressOf } from "../src/compute/kaggle"

test("the watcher's lines about Kaggle's queue are read, and no other line is", () => {
  // waiting in Kaggle's queue: the job is queued, and no time is named
  expect(progressOf('{"progress": {"status": "queued"}}')).toEqual({ status: "queued" })
  // started there: when, and until when its limit runs from then
  expect(progressOf('{"progress": {"status": "running", "startedAt": 1796761000000, "deadlineAt": 1796762080000}}')).toEqual({ status: "running", startedAt: 1796761000000, deadlineAt: 1796762080000 })
  // the result, which is the last line, and what the library prints, are not progress
  expect(progressOf('{"status": "completed", "exitCode": 0}')).toBeUndefined()
  expect(progressOf("Kernel version 1 successfully pushed.")).toBeUndefined()
  expect(progressOf('{"progress": {"status": "completed"}}')).toBeUndefined()
  expect(progressOf('{"progress": {"status": "running", "startedAt": "soon"}}')).toEqual({ status: "running" })
  expect(progressOf('{"progress": ')).toBeUndefined()
})
