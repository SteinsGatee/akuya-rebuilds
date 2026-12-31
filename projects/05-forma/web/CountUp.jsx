// Cutplane's integer-only adaptation of React Bits CountUp by David Haz.
// Retains the count-mode props and accessible final value. GSAP drives both
// this counter and the camera transitions. See LICENSE.react-bits.txt.
import React, { useLayoutEffect, useRef } from 'react'
import { gsap } from 'gsap'

export default function CountUp({ to, from = 0, duration = 1 }) {
  const text = useRef(null)
  const previous = useRef(from)
  useLayoutEffect(() => {
    const node = text.current
    const counter = { value: previous.current }
    const tween = gsap.to(counter, {
      value: to,
      duration,
      ease: 'expo.out',
      snap: { value: 1 },
      onUpdate() {
        previous.current = counter.value
        node.textContent = String(counter.value)
      },
    })
    return () => tween.kill()
  }, [to, duration])
  return (
    <span>
      <span className="sr">{to}</span>
      <span ref={text} aria-hidden="true">
        {to}
      </span>
    </span>
  )
}
