// Adapted for this app from React Bits AnimatedContent (mount/vertical variant).
// https://reactbits.dev/animations/animated-content · David Haz, see REACT-BITS-LICENSE.txt
import React, { useLayoutEffect, useRef } from 'react'
import { gsap } from 'gsap'
import Lenis from 'lenis'
import 'lenis/dist/lenis.css'

export function AnimatedContent({ children, className, distance = 12, stagger = 0 }) {
  const root = useRef(null)
  useLayoutEffect(() => {
    const container = root.current
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const context = gsap.context(() => {
      const targets = stagger ? [...container.children] : [container]
      gsap.fromTo(
        targets,
        { opacity: 0, y: distance },
        { opacity: 1, y: 0, duration: 0.36, stagger, ease: 'power3.out', clearProps: 'transform,opacity' },
      )
    }, container)
    return () => context.revert()
  }, [distance, stagger])
  return (
    <div ref={root} className={className}>
      {children}
    </div>
  )
}

export function usePageScroll() {
  useLayoutEffect(() => {
    const media = gsap.matchMedia()
    media.add('(prefers-reduced-motion: no-preference)', () => {
      const lenis = new Lenis({ autoRaf: true, anchors: true, allowNestedScroll: true })
      return () => lenis.destroy()
    })
    return () => media.revert()
  }, [])
}
