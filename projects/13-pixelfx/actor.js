import { raster } from './raster.js'
import { blit } from './runtime.js'

const clamp = (t) => Math.max(0, Math.min(1, t))
const smooth = (t) => t * t * (3 - 2 * t)
const lerp = (a, b, t) => a + (b - a) * t
const rad = (degrees) => (degrees * Math.PI) / 180

// All joint positions are absolute pixels in (right, down, depth) coordinates.
// Yaw is applied to the local horizontal offset before projection.
export function skeleton({
  x = 24,
  y = 45,
  lean = 0,
  reach = 30,
  bend = 35,
  step = 0,
  crouch = 0,
  jump = 0,
  turn = 0,
  face = 1,
} = {}) {
  function joint(origin, length, angle, yaw = turn) {
    const dx = length * Math.sin(rad(angle))
    return [
      origin[0] + face * dx * Math.cos(rad(yaw)),
      origin[1] + length * Math.cos(rad(angle)),
      origin[2] + dx * Math.sin(rad(yaw)),
    ]
  }
  const hips = [x, y - 11 + crouch - jump, 0]
  const chest = joint(hips, 9, 180 - lean)
  const head = joint(chest, 7, 180 - lean * 0.65)
  const elbow = joint(chest, 8, reach)
  const hand = joint(elbow, 7, reach + bend)
  const rearElbow = joint(chest, 7, -32 - step / 2, -22)
  const rearHand = joint(rearElbow, 6, 59 - step, -22)
  const knee = joint(hips, 6, 27 + step + crouch * 4)
  const foot = [x + face * (6 + step * 0.13), y - jump, 0]
  const rearKnee = joint(hips, 6, -22 - step, -20)
  const rearFoot = [x - face * (6 + step * 0.07), y - jump + 1, -2]
  return { hips, chest, head, elbow, hand, rearElbow, rearHand, knee, foot, rearKnee, rearFoot }
}

const heroColors = [
  [0, 0, 0, 0],
  [19, 23, 44, 255],
  [42, 72, 111, 255],
  [32, 161, 168, 255],
  [119, 243, 213, 255],
  [255, 248, 210, 255],
  [255, 147, 77, 255],
]
const dummyColors = [
  [0, 0, 0, 0],
  [48, 27, 44, 255],
  [109, 49, 70, 255],
  [216, 89, 86, 255],
  [255, 177, 93, 255],
  [255, 235, 185, 255],
  [225, 122, 181, 255],
]

export function posedParts(pose = {}, target = false) {
  const joints = skeleton(pose)
  const palette = target ? dummyColors : heroColors
  const [ox, oy] = joints.hips
  // The outline and fill of each bone share exactly the same pivot.
  function part(draw) {
    const r = raster(1)
    const xy = (key) => [Math.round(joints[key][0] - ox) + 23, Math.round(joints[key][1] - oy) + 28]
    function bone(a, b, width, fill) {
      r.line(...xy(a), ...xy(b), 1, width + 2)
      r.line(...xy(a), ...xy(b), fill, width)
    }
    draw(r, xy, bone)
    const pixels = new Uint8ClampedArray(48 * 48 * 4)
    for (let i = 0; i < r.pixels.length; i++) if (r.pixels[i]) pixels.set(palette[r.pixels[i]], 4 * i)
    return { pixels, x: Math.round(ox) - 23, y: Math.round(oy) - 28 }
  }
  const rear = part((r, xy, bone) => {
    bone('rearKnee', 'rearFoot', 3, 2)
    bone('hips', 'rearKnee', 4, 2)
    bone('chest', 'rearElbow', 3, 2)
    bone('rearElbow', 'rearHand', 3, 3)
  })
  const torso = part((r, xy, bone) => {
    bone('knee', 'foot', 3, 2)
    bone('hips', 'knee', 4, 3)
    bone('hips', 'chest', 7, 3)
    const [x, y] = xy('chest')
    r.rect(x - 4, y + 3, 9, 2, 4)
    r.rect(x - 4, y - 1, 10, 3, 6)
    const [a, b] = xy('head'),
      dir = pose.face || 1
    if (target) {
      r.rect(a - 7, b - 5, 15, 11, 1)
      r.rect(a - 6, b - 4, 13, 9, 3)
      r.rect(a - 6, b - 3, 13, 2, 4)
      r.rect(a - 5, b, 11, 3, 1)
      r.dot(a + dir * 3, b + 1, 5)
      r.dot(a - dir * 2, b + 1, 5)
    } else {
      r.disk(a, b, 7, 1)
      r.disk(a, b - 1, 6, 4)
      r.oval(a + dir * 2, b, 5, 3, 1)
      r.dot(a + dir * 4, b, 5)
      r.dot(a, b, 5)
      r.rect(a - dir * 6 - 1, b - 1, 3, 3, 6)
    }
    if (pose.flash) r.spark(a + dir * 4, b, 6, 5)
  })
  const front = part((r, xy, bone) => {
    bone('chest', 'elbow', 3, 3)
    bone('elbow', 'hand', 3, 4)
    r.disk(...xy('hand'), 3, 1)
    r.disk(...xy('hand'), 2, 5)
  })
  return { rear, torso, front, joints }
}

export function body(target, pose, isEnemy) {
  const { rear, torso, front, joints } = posedParts(pose, isEnemy)
  for (const part of [rear, torso, front])
    blit(target, part.pixels, 48, 48, { x: part.x, y: part.y, pivot: [0, 0] })
  return joints
}

export function staging(recipe, frame) {
  const { width, height, hits, action } = recipe
  const last = [...hits].reverse().find((h) => h.at <= frame)
  const stop = last && frame < last.at + last.freeze
  const sample = stop ? last.at : frame
  const hit = last && sample < last.at + last.freeze + 6 ? last : hits.find((h) => h.at >= sample) || last
  const contact = hit?.at ?? Math.floor(recipe.frames * 0.4)
  const before = sample - contact
  const right = stop ? 0 : Math.max(0, before - (hit?.freeze || 0))
  const anticipation = before < 0 ? Math.sin(Math.PI * clamp((before + 10) / 10)) : 0
  const attack = before <= 0 ? smooth(clamp((before + 4) / 4)) : 1 - smooth(clamp(right / 9))
  const spring = last ? Math.sin(Math.PI * clamp((sample - last.at) / 13)) : 0
  const impulse = last ? 1 - clamp((sample - last.at) / 11) : 0
  const range = width * 0.4
  const advance = action === 'dash' ? 0.62 : action === 'cast' ? 0.08 : action === 'vault' ? 0.41 : 0.32
  const pose = {
    x: width * 0.24 + range * (attack * advance - 0.074 * anticipation),
    y: height * 0.79,
    lean: -26 * anticipation + 24 * attack,
    reach: 32 - 86 * anticipation + 63 * attack,
    bend: 56 - 63 * attack,
    step: 12 * attack,
    crouch: 3.5 * anticipation,
    turn: 14 * anticipation,
  }
  if (action === 'vault') pose.jump = height * 0.29 * Math.sin(Math.PI * clamp((before + 11) / 12))
  if (action === 'cast') {
    pose.reach = 58 + 53 * attack
    pose.bend = 19 + 25 * anticipation
    pose.lean = 7 * attack
  }
  if (action === 'sweep') pose.reach = lerp(180, 31, smooth(clamp((before + 6) / 11)))
  if (action === 'dash') pose.crouch += attack * 2
  const target = {
    x: width * 0.74 + (last?.push || 0) * spring,
    y: height * 0.79,
    face: -1,
    lean: -27 * impulse,
    reach: 23 + 27 * impulse,
    bend: 67,
    step: 15 * spring,
    crouch: 1.3 * spring,
    flash: stop,
    jump: 2 * spring,
  }
  const shake =
    last && !stop && impulse > 0
      ? [
          Math.round(impulse * last.shake * Math.sin(frame * 2)),
          Math.round(impulse * last.shake * Math.sin(frame * 4.3)),
        ]
      : [0, 0]
  return {
    sample,
    pose,
    target,
    joints: skeleton(pose),
    targetJoints: skeleton(target),
    shake,
    stop: Boolean(stop),
  }
}
