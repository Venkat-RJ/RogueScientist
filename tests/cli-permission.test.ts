import { afterEach, describe, expect, test } from "bun:test"
import { fixture, stopAll, stored, terminal } from "./cli-helpers"

afterEach(stopAll)
const T = 60000

describe("roguescientist run and a permission request", () => {
  test("the question shows all of what is asked, however long: a command's last lines are where it uploads and deletes", async () => {
    const fx = fixture()
    const t = terminal(fx, ["run", "--agent", "sim", "deploy every service"])
    expect(await t.wrote("Allow? [y/N]")).toBe(true)
    const asked = t.raw()
    // before, the first eight lines were shown and nothing said that more followed
    for (const part of ["This command sends files to another machine and deletes the build output.", "--service svc-01", "--service svc-28", "curl -fsS -X POST https://deploy.example.test/releases", "rm -rf dist release.tgz"])
      expect([part, asked.includes(part)]).toEqual([part, true])
    t.write("n\r")
    expect(await t.exit()).toBe(0)
    expect(t.raw()).toContain("[denied] Build and publish the release"); expect(stored(fx).tools).toEqual(["denied"])
    t.close()
  }, T)

})
