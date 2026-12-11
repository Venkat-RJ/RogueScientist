import { expect, test } from "bun:test"
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "./helpers"
import { classificationCounts } from "../src/board/classification"

test("classification joins verified case IDs and distinguishes corrections from regressions", () => {
  const dir = tempDir(), write = (name: string, contents: string) => {
    const path = join(dir,name); writeFileSync(path,contents); return path
  }
  const actual = write("truth.csv", 'CaseId,Outcome,Name\n1,Y,"a,b"\n2,N,"c\nd"\n3,N,e\n4,Y,f\n')
  const pred = write("validation.csv", 'CaseId,Outcome\n3,Y\n1,Y\n2,N\n')
  const base = write("base.csv", 'CaseId,Outcome\n2,Y\n1,Y\n3,N\n')
  expect(classificationCounts(pred,actual,base,"model",2/3,3)).toMatchObject({ counts:[[1,1],[0,1]], correct:2, total:3, fixed:1,regressed:1,missed:["3"] })
  expect(classificationCounts(pred,actual,base,"model",0.5,3)).toBeUndefined()
  expect(classificationCounts(pred,actual,base,"model",2/3,4)).toBeUndefined()
  writeFileSync(pred,"CaseId,Outcome\n1,Y\n1,Y\n2,N\n")
  expect(classificationCounts(pred,actual,base,"model",1,3)).toBeUndefined()
})
