/**
 * Which machine a job runs on is Rogue Scientist's choice. An agent says what the job needs (a GPU or not, and for about how
 * long) and Rogue Scientist picks from what is there, by rules a person can read here, instead of each agent weighing the
 * machines anew and writing down a reason of its own. The choice and the reason are recorded with the job.
 *
 * The rules, in order. A job that needs no GPU runs on this machine: it is free and holds the files. A job that needs
 * one runs on this machine when it has one and the job is short; otherwise on a Colab runtime the person has already
 * approved; otherwise on Kaggle when it is signed in; otherwise on this machine's GPU however long the job is. Paid
 * machines (Hugging Face Jobs) are never chosen here: the person approves those. When nothing fits, the agent is
 * told to ask the person, and nothing is started.
 */
import type { ComputeResource, ComputeRuntime } from "./types"

export type Needs = "cpu" | "gpu"
export interface MachineChoice { runtimeId: string; label: string; reason: string }
/** A job on this machine's own GPU longer than this goes to a machine elsewhere when one is free, so the person's machine stays usable. */
export const LOCAL_GPU_MINUTES = 60

export function chooseMachine(needs: Needs, minutes: number | undefined, resources: ComputeResource[], leases: ComputeRuntime[]): MachineChoice {
  const local = resources.find(r => r.id === "local")
  const here = local?.label ?? "this machine"
  if (needs === "cpu") return { runtimeId: "local", label: here, reason: "the job needs no GPU, and this machine costs nothing and already holds the files" }
  const long = minutes !== undefined && minutes > LOCAL_GPU_MINUTES
  const localGpu = local?.status === "available" && local.gpuName ? local : undefined
  if (localGpu && !long) return { runtimeId: "local", label: here, reason: `the job needs a GPU, this machine has one (${localGpu.gpuName}) and the job is ${minutes === undefined ? "not said to be long" : `about ${minutes} minutes`}` }
  const lease = leases.find(l => l.status === "ready" && l.deadlineAt > Date.now())
  if (lease) return { runtimeId: lease.id, label: `Colab runtime ${lease.id}`, reason: `the job needs a GPU${localGpu ? ` for more than ${LOCAL_GPU_MINUTES} minutes` : " and this machine has none"}, and a Colab runtime the person approved is ready (${lease.gpuName ?? lease.accelerator})` }
  const kaggle = resources.find(r => r.id === "kaggle" && r.status === "available")
  if (kaggle) return { runtimeId: "kaggle", label: kaggle.label, reason: `the job needs a GPU${localGpu ? ` for more than ${LOCAL_GPU_MINUTES} minutes` : " and this machine has none"}, and Kaggle is signed in and costs nothing` }
  if (localGpu) return { runtimeId: "local", label: here, reason: `the job needs a GPU, and this machine's own (${localGpu.gpuName}) is the only one available` }
  throw new Error("No GPU is available: this machine has none, no Colab runtime is approved and Kaggle is not signed in. Nothing was started. Tell the person, in the last line of your reply: Need from you: a GPU for this job, from Laboratory → Compute (approve a Colab runtime, or sign in to Kaggle).")
}
