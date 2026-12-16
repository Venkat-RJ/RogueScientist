import { describe, expect, test } from "bun:test"
import { figure, requestCard, requestLine, requestTitle, requestWord } from "../src/ui/kit/request"
import { standing, type Release, type RequestFacts } from "../src/research/release-state"

const base: Release = { id: "release-1", project: "/p", jobId: "job-1", kind: "kaggle", destination: "santa-2026", artifact: "submission.csv", remotePath: "submission.csv", visibility: "competition submission", sha256: "x", bytes: 10, status: "pending" }
const at = new Date(2026, 11, 12, 17, 26).getTime(), now = new Date(2026, 11, 12, 18, 0).getTime()
const text = (r: Release, f: RequestFacts, width = 52) => requestCard(r, f, width, now).lines.map(l => l.map(c => c.t).join("").trimEnd())

describe("a request to send a file out, as a card", () => {
  test("one that waits: the score here, what was checked, when it was made ready, and one line", () => {
    const f: RequestFacts = { job: "lead: stage the best file", at, score: 124759, checked: { accepted: 1000, total: 1000, unit: "puzzles" }, rows: 1000, note: "999 public programs as they are, 1 of our own" }
    const card = requestCard(base, f, 52, now)
    expect(card.title).toBe("Send to Kaggle?"); expect(card.right).toBe("santa-2026"); expect(card.actions).toEqual(["send", "remove"])
    expect(text(base, f)).toEqual([
      "124,759          ✓ valid   1,000 of 1,000",
      "score here       ◷ ready   17:26",
      "",
      "999 public programs as they are, 1 of our own",
    ])
    // the figure is what is read first: in the colour of a result, and bold
    expect(card.lines[0]![0]).toMatchObject({ tone: "good", bold: true })
    // no row of the card holds a checksum, a count of bytes or the id of the request
    expect(text(base, f).join("\n")).not.toMatch(/sha|bytes|release-|job-/i)
  })
  test("not all of it accepted is a warning, and with no check the rows of the file are said", () => {
    const part = requestCard(base, { at, score: 0.91, checked: { accepted: 806, total: 1000 } }, 52, now)
    expect(part.lines[0]!.map(c => c.t).join("")).toBe("0.91             ! valid   806 of 1,000"); expect(part.lines[0]![1]).toMatchObject({ tone: "warn" })
    expect(text(base, { at, score: 0.91, rows: 418 })[0]).toBe("0.91             ✓ rows    418")
    // with no line of the agent's, the job the file came from is the line
    expect(text(base, { at, job: "train" }).at(-1)).toBe("train")
    // and with no score the file is named, and that it has none here
    expect(text(base, { at }).slice(0, 2)).toEqual(["submission.csv   ◷ ready   17:26", "no score here"])
  })
  test("one that was sent: when, and what the provider made of it", () => {
    const sent: Release = { ...base, status: "sent", sentAt: at + 15 * 60_000 }
    const scoring = requestCard(sent, { score: 124759, sentAt: sent.sentAt, given: { final: false } }, 52, now)
    expect(scoring.title).toBe("Sent to Kaggle"); expect(scoring.actions).toEqual(["scores"])
    expect(scoring.lines.map(l => l.map(c => c.t).join("").trimEnd())).toEqual(["124,759          ✓ sent    17:41", "score here       ◌ Kaggle  is scoring it"])
    const done = requestCard(sent, { score: 124759, sentAt: sent.sentAt, given: { final: true, public: "124759", private: "0.91523" } }, 52, now)
    expect(done.actions).toEqual([])
    expect(done.lines.map(l => l.map(c => c.t).join("").trimEnd())).toEqual(["124,759          ✓ sent    17:41", "score here       ★ Kaggle  124,759", "                 ★ private 0.91523"])
    expect(text(sent, { sentAt: sent.sentAt, given: { final: true, failed: true } })[1]).toBe("no score here    ✗ Kaggle  could not score it")
    expect(text(sent, { sentAt: sent.sentAt })[1]).toBe("no score here    ◌ Kaggle  score not read yet")
  })
  test("a publication says who can read the repository, and one that was not confirmed says why", () => {
    const hub: Release = { ...base, kind: "model", destination: "me/model", artifact: "model.safetensors", visibility: "public" }
    const card = requestCard(hub, { at }, 52, now)
    expect(card.title).toBe("Publish to Hugging Face?"); expect(card.lines[2]![0]).toMatchObject({ t: "◇ ", tone: "warn" })
    const lost: Release = { ...base, status: "unknown", error: "Error: the connection\nclosed" }
    expect(requestTitle(lost)).toBe("Kaggle did not confirm it")
    expect(text(lost, { score: 5 })).toEqual(["5                ? sent    not confirmed", "score here", "", "Error: the connection closed"])
    // whose score it is: a check of these bytes is the file's score here, and the job's own last number is the job's
    expect(text(base, { at, score: 0.8492, scoreOf: "check" }).slice(0, 2)).toEqual(["0.8492           ◷ ready   17:26", "score here"])
    expect(text(base, { at, score: 0.8492, scoreOf: "job", rows: 418 }).slice(0, 2)).toEqual(["0.8492           ✓ rows    418", "score of its job ◷ ready   17:26"])
    expect(text(base, { at, score: 0.8492, scoreOf: "job" }, 30).slice(0, 2)).toEqual(["0.8492", "score of its job"])
    expect(requestCard(lost, {}, 52, now).actions).toEqual([])
  })
  test("in a narrow card the figure stands above its marks, and nothing is wider than the card", () => {
    const f: RequestFacts = { at, score: 124759, checked: { accepted: 1000, total: 1000 }, note: "999 public programs as they are, 1 of our own" }
    const rows = text(base, f, 30)
    expect(rows.slice(0, 4)).toEqual(["124,759", "score here", "✓ valid   1,000 of 1,000", "◷ ready   17:26"])
    for (const row of rows) expect(Bun.stringWidth(row)).toBeLessThanOrEqual(30)
    expect(rows.at(-1)!.endsWith("…")).toBe(true)
  })
  test("a request in one row of the Inbox: the score and where it goes, and once it went what the provider made of it", () => {
    expect(requestWord(base)).toBe("Send"); expect(requestLine(base, { score: 124542 })).toBe("124,542 to Kaggle")
    // a file with no score here is named
    expect(requestLine(base, {})).toBe(`${base.artifact} to Kaggle`)
    const sent: Release = { ...base, status: "sent" }
    expect(requestWord(sent)).toBe("Sent")
    expect(requestLine(sent, { score: 124546, given: { final: true, public: "124546" } })).toBe("124,546 · Kaggle scored it 124,546")
    expect(requestLine(sent, { score: 124546, given: { final: false } })).toBe("124,546 · Kaggle is scoring it")
    expect(requestLine(sent, { score: 124546, given: { final: true, failed: true } })).toBe("124,546 · Kaggle could not score it")
    expect(requestLine(sent, { score: 124546 })).toBe("124,546 · Kaggle has not said a score yet")
    const hub: Release = { ...base, kind: "model", destination: "me/model" }
    expect(requestWord(hub)).toBe("Publish"); expect(requestLine(hub, {})).toBe(`${base.artifact} to Hugging Face`)
    expect(requestWord({ ...hub, status: "sent" })).toBe("Published"); expect(requestLine({ ...hub, status: "sent" }, {})).toBe(`${base.artifact} to Hugging Face`)
    const lost: Release = { ...base, status: "unknown" }
    expect(requestWord(lost)).toBe("Unconfirmed"); expect(requestLine(lost, { score: 1.5 })).toBe("1.5 · Kaggle did not confirm it")
  })
  test("of the requests that wait for one destination only the newest stands", () => {
    const req = (id: string, status: Release["status"], destination = "santa-2026"): Release => ({ ...base, id, status, destination })
    const all = [req("a", "pending"), req("b", "pending"), req("c", "sent"), req("d", "pending", "titanic"), req("e", "pending"), req("f", "withdrawn")]
    const times: Record<string, number> = { a: 1, b: 5, c: 2, d: 1, e: 3, f: 9 }
    // the newest of all is one that was removed: none of the older ones waits in its place
    expect(standing(all, r => times[r.id]).map(r => r.id)).toEqual(["c", "d", "f"])
    // without it the newest that waits stands, and the older ones do not
    expect(standing(all.slice(0, 5), r => times[r.id]).map(r => r.id)).toEqual(["b", "c", "d"])
    // the newest was sent: the older ones that still say "pending" are not asked of the person
    const sent = [req("a", "pending"), req("b", "pending"), req("z", "sent")]
    expect(standing(sent, r => ({ a: 1, b: 2, z: 3 })[r.id]).map(r => r.id)).toEqual(["z"])
    expect(standing([], () => 0)).toEqual([])
  })
  test("a competition takes one file whatever its name, so only the newest request for it stands; a repository's files stand each on its own", () => {
    const file = (id: string, name: string, kind: Release["kind"] = "kaggle"): Release => ({ ...base, id, kind, artifact: `subs/${name}`, remotePath: name, ...(kind === "kaggle" ? {} : { destination: "me/soil" }) })
    // three files for one competition, each with a name of its own (the soil run, 2026-12-16)
    const soil = [file("a", "sandmaster_mean2_job.csv"), file("b", "ft_snap_joint3_job.csv"), file("c", "stretch_ens2_upper_half_job.csv")]
    expect(standing(soil, r => ({ a: 1, b: 2, c: 3 })[r.id]).map(r => r.id)).toEqual(["c"])
    // two files of one model are two things to publish
    const hub = [file("m", "weights.bin", "model"), file("n", "config.json", "model")]
    expect(standing(hub, r => ({ m: 1, n: 2 })[r.id]).map(r => r.id)).toEqual(["m", "n"])
  })
  test("the figures", () => {
    expect(figure(124759)).toBe("124,759"); expect(figure(0.8412345678)).toBe("0.8412346"); expect(figure(22.07)).toBe("22.07")
  })
})
