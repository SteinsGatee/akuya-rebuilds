import React, { useEffect, useRef, useState } from 'react'
import { Minus, Plus, Scan } from 'lucide-react'

const initial = { z: 1, x: 0, y: 0 }
const clamp = (v, limit) => Math.max(-limit, Math.min(limit, v))

export function DeskView({ number, focused, connect, activate, clickable }) {
  const panel = useRef(null)
  const graphic = useRef(null)
  const pointers = useRef(new Map())
  const block = useRef(false)
  const [view, change] = useState(initial)

  function bounded({ z, x, y }) {
    const img = graphic.current
    const box = panel.current
    const maxX = Math.max(0, (img.clientWidth * z - Math.min(img.clientWidth, box.clientWidth)) / 2)
    const maxY = Math.max(0, (img.clientHeight * z - Math.min(img.clientHeight, box.clientHeight)) / 2)
    return { z, x: clamp(x, maxX), y: clamp(y, maxY) }
  }
  function zoom(multiplier, clientX, clientY) {
    const r = panel.current.getBoundingClientRect()
    const a = clientX === undefined ? 0 : clientX - r.left - r.width / 2
    const b = clientY === undefined ? 0 : clientY - r.top - r.height / 2
    change((v) => {
      const z = Math.max(1, Math.min(5, v.z * multiplier))
      return bounded({ z, x: a - ((a - v.x) * z) / v.z, y: b - ((b - v.y) * z) / v.z })
    })
  }
  function pan(dx, dy) {
    change((v) => bounded({ ...v, x: v.x + dx, y: v.y + dy }))
  }
  function keyboard(e) {
    if (!focused) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        activate(e)
      }
      return
    }
    const commands = {
      '+': () => zoom(1.25),
      '=': () => zoom(1.25),
      '-': () => zoom(0.8),
      f: () => change(initial),
      ArrowLeft: () => pan(54, 0),
      ArrowRight: () => pan(-54, 0),
      ArrowUp: () => pan(0, 54),
      ArrowDown: () => pan(0, -54),
    }
    if (Object.hasOwn(commands, e.key)) {
      e.preventDefault()
      commands[e.key]()
    }
  }
  useEffect(() => {
    change(initial)
    pointers.current.clear()
    if (!focused) return
    const box = panel.current
    const scroll = (e) => {
      e.preventDefault()
      zoom(e.deltaY < 0 ? 1.14 : 1 / 1.14, e.clientX, e.clientY)
    }
    const observer = new ResizeObserver(() => change((v) => bounded(v)))
    observer.observe(box)
    box.addEventListener('wheel', scroll, { passive: false })
    return () => {
      box.removeEventListener('wheel', scroll)
      observer.disconnect()
    }
  }, [focused])
  function start(e) {
    if (!focused) return
    if (!pointers.current.size) block.current = false
    e.currentTarget.setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, [e.clientX, e.clientY])
    if (pointers.current.size > 1 || view.z > 1) block.current = true
  }
  function move(e) {
    if (!focused) return
    const prev = pointers.current.get(e.pointerId)
    if (!prev) return
    const other = [...pointers.current.entries()].find(([id]) => id !== e.pointerId)?.[1]
    const next = [e.clientX, e.clientY]
    if (other) {
      const oldDist = Math.hypot(other[0] - prev[0], other[1] - prev[1])
      const nextDist = Math.hypot(other[0] - next[0], other[1] - next[1])
      if (oldDist > 0) zoom(nextDist / oldDist, (other[0] + next[0]) / 2, (other[1] + next[1]) / 2)
    } else {
      const dx = next[0] - prev[0],
        dy = next[1] - prev[1]
      if (Math.abs(dx) + Math.abs(dy) > 3) block.current = true
      if (view.z > 1) pan(dx, dy)
    }
    pointers.current.set(e.pointerId, next)
  }
  function release(e) {
    pointers.current.delete(e.pointerId)
  }
  return (
    <>
      {focused && (
        <div className="zoom-strip">
          <button onClick={() => zoom(0.8)} disabled={view.z <= 1} aria-label="缩小预览">
            <Minus size={16} />
          </button>
          <output>{Math.round(view.z * 100)}%</output>
          <button onClick={() => zoom(1.25)} disabled={view.z >= 5} aria-label="放大预览">
            <Plus size={16} />
          </button>
          <button onClick={() => change(initial)}>
            <Scan size={16} />
            适应窗口
          </button>
          <small>
            {view.z > 1 ? '拖动平移 · 复位后可点击' : '滚轮或双指缩放'}
            {clickable && view.z === 1 ? ' · 点击会传给主机' : ''}
          </small>
        </div>
      )}
      <div data-lenis-prevent={focused ? '' : undefined} className="wallPlate" ref={panel}>
        <img
          alt={'设备 ' + number}
          tabIndex={0}
          draggable={false}
          style={{
            transform: 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.z + ')',
            cursor: !focused ? 'zoom-in' : view.z > 1 ? 'grab' : clickable ? 'pointer' : 'default',
          }}
          ref={(node) => {
            graphic.current = node
            connect(node)
          }}
          onPointerDown={start}
          onPointerMove={move}
          onPointerUp={release}
          onPointerCancel={release}
          onKeyDown={keyboard}
          onClick={(e) => {
            if (!focused || (!block.current && view.z === 1)) activate(e)
          }}
        />
      </div>
    </>
  )
}
