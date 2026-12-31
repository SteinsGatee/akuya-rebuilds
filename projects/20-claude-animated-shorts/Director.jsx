import React, { useEffect, useRef, useState } from 'react'
import {
  kinds,
  locations,
  gestures,
  props,
  foley,
  weather,
  lights,
  shapes,
  cameras,
  cameraPair,
  newActor,
  newWorld,
  cue,
  storyboard,
} from './script.js'
import { checkStory } from './timeline.js'
import sample from './examples/spring.txt?raw'

const entries = (map) => Object.entries(map)
function Select({ label, value, values, change }) {
  return (
    <label>
      {label}
      <select aria-label={label} value={value} onChange={(e) => change(e.target.value)}>
        {entries(values).map(([key, name]) => (
          <option key={key} value={key}>
            {name}
          </option>
        ))}
      </select>
    </label>
  )
}
function Text({ label, value, change, max = 30 }) {
  const [draft, set] = useState(value)
  useEffect(() => set(value), [value])
  return (
    <label>
      {label}
      <input
        type="text"
        aria-label={label}
        maxLength={max}
        value={draft}
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur()
        }}
        onBlur={() => {
          if (draft.trim()) change(draft.trim())
          else set(value)
        }}
      />
    </label>
  )
}
function Num({ label, value, change, min = -40, max = 40, step = 0.1 }) {
  const [draft, set] = useState(String(value))
  useEffect(() => set(String(value)), [value])
  return (
    <input
      type="number"
      aria-label={label}
      value={draft}
      min={min}
      max={max}
      step={step}
      onChange={(e) => set(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
      onBlur={() => {
        const n = Number(draft)
        if (!draft || !Number.isFinite(n) || n < min || n > max) {
          set(String(value))
          return
        }
        if (n !== value) change(n)
      }}
    />
  )
}
function Vector({ label, values, change }) {
  return (
    <div className="vector">
      <small>{label}</small>
      {values.map((v, i) => (
        <Num
          key={i}
          label={label + ' ' + 'XYZ'[i]}
          value={v}
          change={(n) => change(values.map((old, j) => (i === j ? n : old)))}
        />
      ))}
    </div>
  )
}
function nextID(items, prefix) {
  let n = 1
  while (items.some((item) => item.id === prefix + n)) n++
  return prefix + n
}

export function Screenplay({ close, apply }) {
  const dialog = useRef(null)
  const [text, set] = useState(sample)
  const [message, report] = useState('')
  useEffect(() => {
    const d = dialog.current
    d.showModal()
    return () => d.close()
  }, [])
  function build() {
    try {
      const draft = checkStory(storyboard(text))
      apply(draft)
      close()
    } catch (e) {
      report(e.message)
    }
  }
  return (
    <dialog ref={dialog} onCancel={close} className="script-box" data-lenis-prevent>
      <div className="row">
        <h2>从剧本生成分镜</h2>
        <button onClick={close}>取消</button>
      </div>
      <p>可以直接写几句故事。每句生成一镜，按关键词匹配环境和动作。要精确控制，可照样例一行写一镜。</p>
      <textarea aria-label="剧本文字" value={text} onChange={(e) => set(e.target.value)} />
      <p>按顺序填写场景、秒数、景别、演员与动作、拟音、字幕。各项用 | 分开。生成后替换当前编辑内容。</p>
      <div className="row">
        <button onClick={() => set('# 送花的人\n阿白走到了车站。栗子在灯市向阿白挥手。阿白在温室浇水。')}>
          短故事样例
        </button>
        <button onClick={() => set(sample)}>逐镜样例</button>
        <button className="primary" onClick={build}>
          生成分镜
        </button>
      </div>
      {message && <p role="alert">{message}</p>}
    </dialog>
  )
}

function CastEditor({ story, shot, update, edit }) {
  const [chosen, choose] = useState(shot.actors[0]?.id || story.cast[0].id)
  const c = story.cast.find((a) => a.id === chosen) || story.cast[0]
  const person = shot.actors.find((a) => a.id === c.id)
  const change = (patch) => update({ cast: story.cast.map((a) => (a.id === c.id ? { ...a, ...patch } : a)) })
  const animate = (patch) =>
    edit({ actors: shot.actors.map((a) => (a.id === c.id ? { ...a, ...patch } : a)) })
  function add() {
    const actor = newActor(nextID(story.cast, 'p'), story.cast.length)
    actor.name = '角色 ' + (story.cast.length + 1)
    update({ cast: [...story.cast, actor] })
    choose(actor.id)
  }
  function toggle() {
    if (person)
      edit({
        actors: shot.actors.filter((a) => a.id !== c.id),
        speaker: shot.speaker === c.id ? undefined : shot.speaker,
      })
    else edit({ actors: [...shot.actors, cue(c.id, shot.actors.length ? 0.69 : 0)] })
  }
  return (
    <>
      <div className="row">
        <Select
          label="选择角色"
          value={c.id}
          values={Object.fromEntries(story.cast.map((a) => [a.id, a.name]))}
          change={choose}
        />
        <button onClick={add} disabled={story.cast.length >= 32}>
          新角色
        </button>
        <button onClick={toggle} disabled={!person && shot.actors.length >= 8}>
          {person ? '本镜退场' : '本镜出场'}
        </button>
      </div>
      <div className="two">
        <Text label="角色名" value={c.name} change={(name) => change({ name })} />
        <Select label="造型" value={c.kind} values={kinds} change={(kind) => change({ kind })} />
        <label>
          外套
          <input type="color" value={c.coat} onChange={(e) => change({ coat: e.target.value })} />
        </label>
        <label>
          大小
          <Num
            label="角色大小"
            value={c.scale ?? 1}
            min={0.1}
            max={8}
            change={(scale) => change({ scale })}
          />
        </label>
      </div>
      {person ? (
        <div key={c.id}>
          <div className="two">
            <Select
              label="表演"
              value={person.action}
              values={gestures}
              change={(action) => animate({ action })}
            />
            <Select label="手持物" value={person.prop} values={props} change={(prop) => animate({ prop })} />
            <Select
              label="朝向"
              value={person.face}
              values={{ 1: '朝右', '-1': '朝左' }}
              change={(face) => animate({ face: +face })}
            />
            <label>
              <input
                type="checkbox"
                checked={shot.speaker === c.id}
                onChange={(e) => edit({ speaker: e.target.checked ? c.id : undefined })}
              />
              说话口型
            </label>
          </div>
          <Vector label="起点" values={person.from} change={(from) => animate({ from })} />
          <Vector label="终点" values={person.to} change={(to) => animate({ to })} />
          <small>坐标按 X、Y、Z 排列。X 向右，Y 向上，Z 靠近正面镜头。身份与外套会同步到全片。</small>
        </div>
      ) : (
        <p>这个角色还没出现在这一镜。点「本镜出场」安排位置。</p>
      )}
    </>
  )
}

function SetEditor({ story, shot, update, edit }) {
  const scene = story.scenes.find((s) => s.id === shot.scene)
  const change = (patch) =>
    update({ scenes: story.scenes.map((s) => (s === scene ? { ...s, ...patch } : s)) })
  function add() {
    const next = newWorld(nextID(story.scenes, 'scene'), 'stage')
    next.name = '布景 ' + (story.scenes.length + 1)
    update({
      scenes: [...story.scenes, next],
      shots: story.shots.map((s, i) => (i === shot.index ? { ...s, scene: next.id } : s)),
    })
  }
  function addProp() {
    change({ props: [...scene.props, { kind: 'box', color: '#c65537', scale: 1, at: [0.84, 0, -0.8] }] })
  }
  return (
    <>
      <div className="row">
        <Select
          label="本镜场景"
          value={scene.id}
          values={Object.fromEntries(story.scenes.map((s) => [s.id, s.name]))}
          change={(scene) => edit({ scene })}
        />
        <button onClick={add} disabled={story.scenes.length >= 32}>
          新场景
        </button>
      </div>
      <div className="two">
        <Text label="场景名" value={scene.name} change={(name) => change({ name })} />
        <Select label="布景" value={scene.kind} values={locations} change={(kind) => change({ kind })} />
        <Select label="照明" value={scene.light} values={lights} change={(light) => change({ light })} />
        <Select
          label="天气"
          value={scene.weather}
          values={weather}
          change={(weather) => change({ weather })}
        />
      </div>
      {scene.kind === 'station' && (
        <div className="two">
          {[0, 1].map((i) => (
            <label key={i}>
              列车 {i ? '终点' : '起点'}
              <Num
                label={'列车 ' + i}
                value={shot.train?.[i] ?? 2.1}
                change={(n) => edit({ train: (shot.train || [2.1, 2.1]).map((v, j) => (i === j ? n : v)) })}
              />
            </label>
          ))}
        </div>
      )}
      {scene.kind === 'house' && (
        <div className="two">
          {[0, 1].map((i) => (
            <label key={i}>
              花朵 {i ? '终点' : '起点'}
              <Num
                label={'花朵 ' + i}
                min={0}
                max={3}
                value={shot.growth?.[i] ?? 0}
                change={(n) => edit({ growth: (shot.growth || [0, 0]).map((v, j) => (i === j ? n : v)) })}
              />
            </label>
          ))}
        </div>
      )}
      {scene.props.map((item, index) => {
        const modify = (patch) =>
          change({ props: scene.props.map((old, i) => (i === index ? { ...old, ...patch } : old)) })
        return (
          <details key={index}>
            <summary>
              道具 {index + 1} · {shapes[item.kind]}
            </summary>
            <div className="two">
              <Select label="道具" values={shapes} value={item.kind} change={(kind) => modify({ kind })} />
              <label>
                颜色
                <input type="color" value={item.color} onChange={(e) => modify({ color: e.target.value })} />
              </label>
              <label>
                大小
                <Num
                  label="道具大小"
                  min={0.1}
                  max={8}
                  value={item.scale || 1}
                  change={(scale) => modify({ scale })}
                />
              </label>
              <button onClick={() => change({ props: scene.props.filter((_, i) => i !== index) })}>
                移除道具
              </button>
            </div>
            <Vector label="摆放" values={item.at} change={(at) => modify({ at })} />
            <Vector label="移动至" values={item.to || item.at} change={(to) => modify({ to })} />
          </details>
        )
      })}
      <button onClick={addProp} disabled={scene.props.length >= 60}>
        ＋ 道具
      </button>
      <small>同一场景的镜头共享布景与道具。需要布置独立画面时，新建场景。</small>
    </>
  )
}

export function LensEditor({ shot, edit }) {
  function update(key, offset, values) {
    const tuple = shot[key].slice()
    tuple.splice(offset, values.length, ...values)
    edit({ [key]: tuple })
  }
  return (
    <>
      <div className="lens-kits">
        {entries(cameras).map(([id, name]) => (
          <button key={id} onClick={() => edit(cameraPair(id, shot.actors?.[0]?.from[0] || 0))}>
            {name}
          </button>
        ))}
      </div>
      {['from', 'to'].map((key) => (
        <div key={key}>
          <b>{key === 'from' ? '开始位置' : '结束位置'}</b>
          <Vector
            label={key === 'from' ? '相机起点' : '相机终点'}
            values={shot[key].slice(0, 3)}
            change={(values) => update(key, 0, values)}
          />
          <Vector
            label={key === 'from' ? '注视起点' : '注视终点'}
            values={shot[key].slice(3, 6)}
            change={(values) => update(key, 3, values)}
          />
          <label>
            视角
            <Num
              label={key + ' 视角'}
              value={shot[key][6]}
              min={12}
              max={100}
              step={1}
              change={(v) => update(key, 6, [v])}
            />
            度
          </label>
        </div>
      ))}
      {shot.scene && (
        <div className="two">
          <Select
            label="转场"
            value={shot.transition}
            values={{ cut: '直接切换', fade: '淡入淡出', iris: '圆形开合' }}
            change={(transition) => edit({ transition })}
          />
          <label>
            背景虚化
            <Num
              label="背景虚化"
              value={shot.blur}
              min={0}
              max={12}
              step={0.5}
              change={(blur) => edit({ blur })}
            />
          </label>
        </div>
      )}
    </>
  )
}

export function Director({ story, shot, edit, update }) {
  const [tab, setTab] = useState(0)
  return (
    <div className="director">
      <div className="row">
        {['演员', '布景', '摄影'].map((name, i) => (
          <button key={name} aria-pressed={i === tab} onClick={() => setTab(i)}>
            {name}
          </button>
        ))}
        <Select label="拟音" value={shot.sound} values={foley} change={(sound) => edit({ sound })} />
      </div>
      {tab === 0 && <CastEditor story={story} shot={shot} update={update} edit={edit} />}
      {tab === 1 && <SetEditor story={story} shot={shot} update={update} edit={edit} />}
      {tab === 2 && <LensEditor shot={shot} edit={edit} />}
    </div>
  )
}
