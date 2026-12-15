
/** One square of a layout: its centre, and how far it is turned, in radians. */
export interface Square { x: number; y: number; angle: number } 
/** The corners of a square, counter-clockwise. */
export const cornersOf = (s: Square, size = 1): Array<readonly [number, number]> => { const h = size / 2, cos = Math.cos(s.angle), sin = Math.sin(s.angle); return [[h, h], [-h, h], [-h, -h], [h, -h]].map(([a, b]) => [s.x + a! * cos - b! * sin, s.y + a! * sin + b! * cos] as const) }
/** A square that stands straight is one turned by a whole number of quarter turns. */
export const straight = (s: Square) => { const q = s.angle / (Math.PI / 2); return Math.abs(q - Math.round(q)) < 1e-9 }
