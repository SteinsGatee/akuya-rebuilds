import { launch } from './engine.js'
import { modes, validate, themes } from './design.js'
import { boards, story } from './workshop.js'
import { createGameplay } from './gameplay.js'
import { validateReplay, reference } from './routes.js'

export function simulate(spec, input) {
  validate(spec)
  const plan = input || reference(spec)
  validateReplay(plan)
  const layout = spec.mode === 'story' ? spec.dialogue || story : spec.board || boards[spec.mode] || null
  function run(events) {
    const game = launch(spec, modes[spec.mode], themes[spec.theme], layout, createGameplay, true)
    let ticks = 0,
      step = 0
    while (ticks < 33000) {
      while (step < events.length && events[step][0] <= ticks / 60) {
        const [, key, y] = events[step++]
        game.input(key, y)
      }
      ticks++
      if (game.step(1 / 60) !== 'play') break
    }
    return { ...game.result(), ticks, inputs: step }
  }
  return { reference: run(plan), weak: run(plan.filter((_, i) => i % 2 === 1)), idle: run([]) }
}
