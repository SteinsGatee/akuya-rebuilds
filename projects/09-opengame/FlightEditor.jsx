import React, { useState } from 'react'
import { airfields, defaultFlight } from './design.js'
import { reference } from './routes.js'

const laneNames = ['左', '中', '右']
const themeFor = { dawn: 'dawn', alpine: 'tide', night: 'violet', jungle: 'mint' }
function Scene({ choice, change }) {
  return (
    <label className="scene-picker">
      飞行场景
      <select aria-label="飞行场景" value={choice} onChange={(e) => change(e.target.value)}>
        {Object.entries(airfields).map(([id, label]) => (
          <option value={id} key={id}>
            {label}
          </option>
        ))}
      </select>
    </label>
  )
}

export function FlightQuickEdit({ spec, update, open }) {
  return (
    <div className="quick-flight">
      <Scene
        choice={spec.flight.scene}
        change={(scene) => update({ theme: themeFor[scene], flight: { ...spec.flight, scene } })}
      />
      <button onClick={open}>编辑 3D 航线</button>
    </div>
  )
}

export function FlightEditor({ spec, save }) {
  const [flight, modify] = useState(spec.flight)
  const [route, setRoute] = useState(() =>
    reference(spec).map(([, x, y]) => ({ lane: Math.floor(x / 140), level: Number(y < 525) })),
  )
  const [index, select] = useState(0)
  const current = route[index]
  function place(lane, level) {
    setRoute(route.map((r, i) => (i === index ? { lane, level } : r)))
  }
  function insert() {
    const copy = route.slice()
    copy.splice(index + 1, 0, { lane: (current.lane + 1) % 3, level: 1 - current.level })
    setRoute(copy)
    select(index + 1)
  }
  function remove() {
    const copy = route.filter((v, i) => i !== index)
    setRoute(copy)
    select(Math.min(index, copy.length - 1))
  }
  function apply() {
    save({
      theme: themeFor[flight.scene],
      flight: { ...flight, altitudes: route.map((r) => r.level) },
      goal: route.length,
      course: route.map((r) => r.lane),
    })
  }
  return (
    <section className="flight-editor">
      <div className="flight-config">
        <Scene choice={flight.scene} change={(scene) => modify({ ...flight, scene })} />
        <label>
          机身涂装
          <input
            aria-label="机身涂装"
            type="color"
            value={flight.paint}
            onChange={(e) => modify({ ...flight, paint: e.target.value })}
          />
        </label>
        <label>
          跟拍距离
          <select
            aria-label="跟拍距离"
            value={flight.camera}
            onChange={(e) => modify({ ...flight, camera: e.target.value })}
          >
            <option value="near">近景</option>
            <option value="follow">标准</option>
            <option value="wide">远景</option>
          </select>
        </label>
        <label>
          视角 {flight.fov}°
          <input
            type="range"
            aria-label="相机视角"
            min={52}
            max={76}
            value={flight.fov}
            onChange={(e) => modify({ ...flight, fov: +e.target.value })}
          />
        </label>
      </div>
      <label>
        门环半径 {flight.radius.toFixed(2)}
        <input
          aria-label="门环半径"
          type="range"
          min={1.25}
          max={2.1}
          step={0.01}
          value={flight.radius}
          onChange={(e) => modify({ ...flight, radius: +e.target.value })}
        />
      </label>
      <div className="waypoints">
        {route.map((r, i) => (
          <button
            key={i}
            aria-label={'第 ' + (i + 1) + ' 门'}
            aria-pressed={index === i}
            onClick={() => select(i)}
          >
            <b>{String(i + 1).padStart(2, '0')}</b>
            {laneNames[r.lane]}
            {r.level ? '上' : '下'}
          </button>
        ))}
      </div>
      <p>选择第 {index + 1} 个门环的位置。点下方格子，改变航道和飞行高度。</p>
      <div className="sky-grid">
        {[1, 0].map((level) =>
          laneNames.map((label, lane) => (
            <button
              key={level + '-' + lane}
              aria-pressed={current.lane === lane && current.level === level}
              onClick={() => place(lane, level)}
            >
              {label}
              {level ? '上' : '下'}
            </button>
          )),
        )}
      </div>
      <div className="choices">
        <button disabled={route.length >= 20} onClick={insert}>
          插入一门
        </button>
        <button disabled={route.length <= 1} onClick={remove}>
          移除
        </button>
        <button onClick={() => modify(defaultFlight())}>还原镜头与涂装</button>
        <button className="primary" onClick={apply}>
          应用航线
        </button>
      </div>
      <p>通关目标会设为 {route.length} 分。漏掉一门会消耗一次机会，飞完路线后循环补门。</p>
    </section>
  )
}
