/* What the two canvas pictures share: a small perspective camera, and a flat plate set into it. */
export const DEPTH = 1100; // distance from the eye to the picture plane, in world units

/* view = { cx, cy, s, yaw, pitch } */
export function project(view, x, y, z) {
  const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw);
  const cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
  const x1 = x * cy + z * sy;
  const z1 = z * cy - x * sy;
  const y1 = y * cp - z1 * sp;
  const z2 = z1 * cp + y * sp;
  const k = (DEPTH / (DEPTH + z2)) * view.s;
  return { x: view.cx + x1 * k, y: view.cy + y1 * k, z: z2, k };
}

/* Sets the context so (0,0)-(w,h) is the card c = { x, y, z, yaw, w, h } as the camera sees it, from three
 * projected corners. Returns its outline on screen and whether its face is toward the eye. */
export function plate(ctx, view, dpr, c) {
  const ux = (Math.cos(c.yaw) * c.w) / 2, uz = (Math.sin(c.yaw) * c.w) / 2, h = c.h / 2;
  const p0 = project(view, c.x - ux, c.y - h, c.z - uz);
  const p1 = project(view, c.x + ux, c.y - h, c.z + uz);
  const p2 = project(view, c.x - ux, c.y + h, c.z - uz);
  const ax = (p1.x - p0.x) / c.w, ay = (p1.y - p0.y) / c.w;
  const bx = (p2.x - p0.x) / c.h, by = (p2.y - p0.y) / c.h;
  ctx.setTransform(ax * dpr, ay * dpr, bx * dpr, by * dpr, p0.x * dpr, p0.y * dpr);
  ctx.beginPath();
  ctx.roundRect(0, 0, c.w, c.h, 5);
  return { front: ax * by - ay * bx > 0, k: p0.k, quad: [p0, p1, { x: p1.x + p2.x - p0.x, y: p1.y + p2.y - p0.y }, p2] };
}
