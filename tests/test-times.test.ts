/** How long the tests take (tools/test-times-kit.ts): Bun's report of a run read, kept, and read against the earlier runs of the same machine. */
import { describe, expect, test } from "bun:test"
import { ENOUGH, against, againstSaid, headline, keptOf, markdown, namesTargets, readKept, readReport, said, secs, waitedSaid, type Kept } from "../tools/test-times-kit"

/** A report as Bun writes it: a suite for each file, suites inside for each describe, a case for each test. */
const REPORT = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="bun test" tests="5" assertions="9" failures="1" skipped="1" time="75.5">
  <testsuite name="tests/slow.test.ts" file="tests/slow.test.ts" tests="3" failures="1" skipped="0" time="70.25" hostname="here">
    <testsuite name="the screen" file="tests/slow.test.ts" line="4" tests="2" failures="1" skipped="0" time="70" hostname="here">
      <testcase name="a pane &quot;opens&quot; &amp; closes" classname="the screen" time="60.5" file="tests/slow.test.ts" line="5" assertions="2" />
      <testcase name="it quits" classname="the screen" time="9.5" file="tests/slow.test.ts" line="9" assertions="1">
        <failure type="AssertionError" />
        <error type="Timeout" />
      </testcase>
    </testsuite>
    <testcase name="a plain one" time="0.25" file="tests/slow.test.ts" line="20" assertions="1" />
  </testsuite>
  <testsuite name="tests/quick.test.ts" file="tests/quick.test.ts" tests="2" failures="0" skipped="1" time="1.25" hostname="here">
    <testcase name="adds" classname="sums" time="1.25" file="tests/quick.test.ts" line="3" assertions="5" />
    <testcase name="waits for a service" classname="sums" time="0" file="tests/quick.test.ts" line="7" assertions="0">
      <skipped />
    </testcase>
  </testsuite>
</testsuites>
`
const MAC = "macOS arm64, 15 cores"
const run = (files: Record<string, number>, more: Partial<Kept> = {}): Kept => ({ at: "2026-12-15T10:00:00.000Z", commit: "abc1234", changed: false, machine: MAC, bun: "1.4.5", seconds: Object.values(files).reduce((a, b) => a + b, 0), tests: 5, failed: 0, files, ...more })

describe("how long the tests take", () => {
  test("Bun's report is read by file and by test: a file is a suite under the top, a failed test is counted once", () => {
    const r = readReport(REPORT)
    expect(r).toMatchObject({ seconds: 75.5, tests: 5, failed: 1, skipped: 1 })
    expect(r.files).toEqual([{ file: "tests/slow.test.ts", seconds: 70.25, tests: 3, failed: 1 }, { file: "tests/quick.test.ts", seconds: 1.25, tests: 2, failed: 0 }])
    // a test is named with what it stands under, as it was written
    expect(r.cases.map(c => `${c.file}: ${c.name} ${c.seconds}`)).toEqual(['tests/slow.test.ts: the screen > a pane "opens" & closes 60.5', "tests/slow.test.ts: the screen > it quits 9.5", "tests/slow.test.ts: a plain one 0.25", "tests/quick.test.ts: sums > adds 1.25", "tests/quick.test.ts: sums > waits for a service 0"])
    // what is no report is an empty one, and breaks nothing
    expect(readReport("")).toEqual({ seconds: 0, tests: 0, failed: 0, skipped: 0, files: [], cases: [] })
  })
  test("the rows say the whole, each file with its share, what the files do not add up to, and the longest tests", () => {
    const rows = said(readReport(REPORT), `${MAC}, Bun 1.4.5`)
    expect(rows[0]).toBe("Test time: 1m 16s for 5 tests in 2 files on this machine (macOS arm64, 15 cores, Bun 1.4.5). 1 test failed, 1 skipped.")
    expect(rows).toContain("    1m 10s   93%  tests/slow.test.ts (3 tests, 1 failed)"); expect(rows).toContain("      1.3s    2%  tests/quick.test.ts (2 tests)")
    expect(rows).toContain("      4.0s    5%  loading the files, and what runs between tests")
    expect(rows.indexOf('    1m 01s  tests/slow.test.ts: the screen > a pane "opens" & closes')).toBeGreaterThan(rows.indexOf("The tests that took longest:"))
    // only the longest are shown where there are more, and the others are added up
    const few = said(readReport(REPORT), MAC, undefined, { files: 1, cases: 2, changes: 1 })
    expect(few).toContain("The time of each file, longest first (the 1 longest; --all gives every file):"); expect(few).toContain("      1.3s    2%  the other 1 file together"); expect(few).toContain("The tests that took longest (2 of 5):")
    expect(few.join("\n")).not.toContain("a plain one")
    // with no earlier run to read it against, nothing is said of earlier runs unless that was asked
    expect(rows.join("\n")).not.toContain("earlier run")
    expect(secs(59.94)).toBe("59.9s"); expect(secs(61)).toBe("1m 01s"); expect(headline(readReport(""), MAC)).toBe("Test time: 0.0s for 0 tests in 0 files on this machine (macOS arm64, 15 cores). None failed.")
  })
  test("a run is kept as one line, and a line that cannot be read is left out of the record", () => {
    const k = keptOf(readReport(REPORT), { at: "2026-12-15T10:00:00.000Z", commit: "abc1234", changed: true, machine: MAC, bun: "1.4.5" })
    expect(k).toEqual({ at: "2026-12-15T10:00:00.000Z", commit: "abc1234", changed: true, machine: MAC, bun: "1.4.5", seconds: 75.5, tests: 5, failed: 1, files: { "tests/slow.test.ts": 70.25, "tests/quick.test.ts": 1.25 } })
    expect(readKept(`${JSON.stringify(k)}\n{"cut": tr\n\n"words"\n${JSON.stringify(k)}\n`)).toEqual([k, k])
  })
  test("a run is read against the earlier runs of the same machine only, and a file is called slower only where its own record can tell", () => {
    const now = run({ "tests/a.test.ts": 30, "tests/b.test.ts": 5, "tests/c.test.ts": 2 })
    // no earlier run, and a run of another machine is no earlier run of this one
    expect(against(now, [])).toMatchObject({ runs: 0, known: 0 })
    expect(against(now, [run({ "tests/a.test.ts": 90 }, { machine: "macOS arm64, 3 cores, waits stretched 2 times" })]).runs).toBe(0)
    expect(againstSaid(readReport(REPORT), against(now, []))).toEqual(["No earlier run is kept for this machine: there is nothing to read this one against."])
    // a short record: the figures of the last run, and that it is too short to tell
    const two = [run({ "tests/a.test.ts": 20, "tests/b.test.ts": 5.5, "tests/c.test.ts": 2 }), run({ "tests/a.test.ts": 21, "tests/b.test.ts": 5.25 })]
    const short = against(now, two)
    expect(short).toMatchObject({ runs: 2, whole: [27.5], slower: [], faster: [], known: 3, enough: 0 })
    expect(short.last).toEqual([{ file: "tests/a.test.ts", seconds: 30, before: 21 }, { file: "tests/b.test.ts", seconds: 5, before: 5.25 }, { file: "tests/c.test.ts", seconds: 2, before: 2 }])
    expect(againstSaid(readReport(REPORT), short)).toEqual([
      "The whole took 1m 16s. The 1 earlier run of the same files on this machine took 27.5s.",
      `Every file has fewer than ${ENOUGH} earlier runs on this machine, too few to tell a slower file from an ordinary one. The largest differences against the last run:`,
      "  tests/a.test.ts: 30.0s, was 21.0s", "  tests/b.test.ts: 5.0s, was 5.3s", "  tests/c.test.ts: 2.0s, was 2.0s",
    ])
    // enough earlier runs: above all of them is slower, below all of them faster, inside them is neither, each with how many runs that is read from
    const three = [...two, run({ "tests/a.test.ts": 19, "tests/b.test.ts": 6, "tests/c.test.ts": 3 }), run({ "tests/a.test.ts": 22, "tests/b.test.ts": 5.5, "tests/c.test.ts": 1 })]
    const full = against(run({ "tests/a.test.ts": 30, "tests/b.test.ts": 4, "tests/c.test.ts": 2 }), three)
    expect(full).toMatchObject({ runs: 4, known: 3, enough: 3, last: [] })
    expect(full.slower).toEqual([{ file: "tests/a.test.ts", seconds: 30, least: 19, most: 22, runs: 4 }]); expect(full.faster).toEqual([{ file: "tests/b.test.ts", seconds: 4, least: 5.25, most: 6, runs: 4 }])
    const told = againstSaid(readReport(REPORT), full)
    expect(told).toContain("Slower than in every earlier run, by more than those runs differ among themselves, 1 file:"); expect(told).toContain("  tests/a.test.ts: 30.0s, above all 4 earlier runs (19.0s to 22.0s)")
    expect(told).toContain("Faster than in every earlier run, by more than those runs differ among themselves, 1 file:"); expect(told).toContain("  tests/b.test.ts: 4.0s, below all 4 earlier runs (5.3s to 6.0s)")
    expect(told.join("\n")).not.toContain("tests/c.test.ts")
    // Above every earlier run is not enough: a file is slower where it lies above them by more than they differ among
    // themselves. 23 is above 19 to 22 by 1, and they differ by 3: an ordinary difference, and nothing is said of it.
    // (A file of 12.03 seconds was called slower for 12.04, in the first run of the tool.)
    const near = against(run({ "tests/a.test.ts": 23, "tests/b.test.ts": 5 }), three)
    expect(near).toMatchObject({ slower: [], faster: [], enough: 2 })
    expect(againstSaid(readReport(REPORT), near)).toContain(`No file lies outside its earlier runs by more than those runs differ among themselves (2 files with ${ENOUGH} earlier runs or more).`)
    // where the figures read the same in tenths they are given in hundredths
    const steady = [12.02, 12.03, 12.03].map(s => run({ "tests/a.test.ts": s }))
    expect(againstSaid(readReport(REPORT), against(run({ "tests/a.test.ts": 12.049 }), steady))).toContain("  tests/a.test.ts: 12.05s, above all 3 earlier runs (12.02s to 12.03s)")
  })
  test("on the page of a run on GitHub the same rows are tables, and a bar in the name of a test does not break one", () => {
    const page = markdown(readReport(REPORT.replace("it quits", "it quits | at once")), `${MAC}, Bun 1.4.5`)
    expect(page).toStartWith("## How long the tests took\n\nTest time: 1m 16s for 5 tests in 2 files")
    expect(page).toContain("| `tests/slow.test.ts` | 1m 10s | 93% | 3, 1 failed |"); expect(page).toContain("| loading the files, and what runs between tests | 4.0s | 5% | |")
    expect(page).toContain("| `tests/slow.test.ts`: the screen > it quits \\| at once | 9.5s |")
    expect(page).not.toContain("\u2014")
  })
  test("how long a run on GitHub waited for a machine is said from when it was asked for and when its job began", () => {
    expect(waitedSaid("2026-12-14T17:12:00Z", "2026-12-14T17:43:48Z")).toBe("This run waited 31m 48s for a machine before its job began.")
    expect(waitedSaid("2026-12-15T12:37:00Z", "2026-12-15T12:37:04Z")).toBe("This run waited 4s for a machine before its job began.")
    // what GitHub did not give is not made into a figure
    for (const [a, b] of [["", "2026-12-15T12:37:04Z"], ["2026-12-15T12:37:04Z", ""], ["2026-12-15T12:37:04Z", "2026-12-15T12:00:00Z"]]) expect(waitedSaid(a!, b!)).toBe("How long this run waited for a machine could not be read.")
  })
})

test("a test file after a bare --bail is a test to run, and the values of other options are not", () => {
  expect(namesTargets(["--bail", "tests/space.test.ts"])).toBe(true)
  expect(namesTargets(["--bail", "3", "tests/space.test.ts"])).toBe(true)
  expect(namesTargets(["--bail=2"])).toBe(false)
  expect(namesTargets(["--timeout", "30000"])).toBe(false)
  expect(namesTargets(["-t", "goal", "--timeout", "30000", "tests/cli.test.ts"])).toBe(true)
  expect(namesTargets([])).toBe(false)
})
