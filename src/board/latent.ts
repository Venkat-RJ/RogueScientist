/** Diagonalize a small symmetric Gram matrix by Jacobi rotations. Columns of basis
 * are stored as rows so a rotation reads two contiguous arrays. */
export function principalAxes(gram: Float64Array[], basis: Float64Array[], k: number): Float32Array[] {
  const p = gram.length
  for (let sweep = 0; sweep < 50; sweep++) {
    let moved = false
    for (let i = 0; i < p; i++) for (let j = i + 1; j < p; j++) {
      const a = gram[i]!, b = gram[j]!, off = a[j]!
      if (Math.abs(off) <= 1e-12 * Math.max(1, a[i]!, b[j]!)) continue
      moved = true
      const tau = (b[j]! - a[i]!) / (2 * off)
      const t = (tau < 0 ? -1 : 1) / (Math.abs(tau) + Math.hypot(1, tau))
      const c = 1 / Math.hypot(1, t), s = t * c
      a[i]! -= t * off
      b[j]! += t * off
      a[j] = b[i] = 0
      for (let h = 0; h < p; h++) {
        if (h === i || h === j) continue
        const x = a[h]!, y = b[h]!
        gram[h]![i] = a[h] = c * x - s * y
        gram[h]![j] = b[h] = s * x + c * y
      }
      const x = basis[i]!, y = basis[j]!
      for (let h = 0; h < x.length; h++) {
        const old = x[h]!
        x[h] = c * old - s * y[h]!
        y[h] = s * old + c * y[h]!
      }
    }
    if (!moved) break
  }
  const order = Array.from({ length: p }, (_, j) => j).sort((a, b) => gram[b]![b]! - gram[a]![a]!).slice(0, k)
  const scales = order.map(j => Math.sqrt(Math.max(0, gram[j]![j]!)))
  return Array.from({ length: basis[0]?.length ?? 0 }, (_, i) => {
    const v = Float32Array.from(order, (j, h) => basis[j]![i]! * scales[h]!)
    const norm = Math.hypot(...v)
    if (norm > 1e-12) for (let h = 0; h < v.length; h++) v[h]! /= norm
    return v
  })
}
