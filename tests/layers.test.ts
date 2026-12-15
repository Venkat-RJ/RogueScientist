import { describe, expect, test } from "bun:test"
import { breaches } from "../tools/layers"

describe("the layers of src", () => {
  test("the base reaches up to nothing, only the screen reads the screen, no two folders import each other", () => {
    expect(breaches()).toEqual([])
  })
})
