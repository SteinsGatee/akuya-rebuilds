import React, { useState, useRef, useEffect, useLayoutEffect, useMemo } from 'react'
import { createRoot } from 'react-dom/client'
import { Player } from '@remotion/player'
import { useCurrentFrame, useVideoConfig } from 'remotion'
import { createStage } from './stage.js'
import { actions, checkStory, timeline, palettes } from './timeline.js'
import original from './examples/lighthouse.json'
import { AnimatedContent, usePageScroll } from './Motion.jsx'
import './studio.css'

function Movie({ story }) {
  const frame = useCurrentFrame()
  const { width, height } = useVideoConfig()
  const ref = useRef(null)
  const stage = useRef(null)
  useLayoutEffect(() => {
    stage.current = createStage(ref.current, story)
    return () => stage.current.dispose()
  }, [story.palette, story.coat, width, height])
  useLayoutEffect(() => stage.current.draw(frame, story), [frame, story])
  return <canvas ref={ref} width={width} height={height} aria-label="动画预览" />
}

function download(name, blob) {
  const link = document.createElement('a')
  link.download = name
  link.href = URL.createObjectURL(blob)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 5000)
}

const pad = (n) => String(n).padStart(2, '0')
const runtime = (seconds) => pad(Math.floor(seconds / 60)) + ':' + pad(Math.floor(seconds % 60))

function Seconds({ value, onCommit }) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  return (
    <input
      type="number"
      min={0.25}
      max={60}
      step={0.25}
      value={draft}
      aria-label="时长"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        const n = Number(draft)
        if (n >= 0.25 && n <= 60) onCommit(n)
        else setDraft(String(value))
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
    />
  )
}

function Studio() {
  usePageScroll()
  const [story, setStory] = useState(original)
  const [frame, setFrame] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState('')
  const abort = useRef(null)
  const player = useRef(null)
  const video = useRef(null)
  const file = useRef(null)
  const { shots, frames } = useMemo(() => timeline(story), [story])
  const shot = shots.find((s) => s.end > frame) || shots.at(-1)
  const inputProps = useMemo(() => ({ story }), [story])
  useEffect(() => {
    const p = player.current
    const onFrame = (e) => setFrame(e.detail.frame)
    const play = () => setPlaying(true)
    const pause = () => setPlaying(false)
    const events = { frameupdate: onFrame, play, pause, ended: pause }
    for (const [type, fn] of Object.entries(events)) p.addEventListener(type, fn)
    return () => {
      for (const [type, fn] of Object.entries(events)) p.removeEventListener(type, fn)
    }
  }, [])
  function seek(f) {
    player.current.pause()
    player.current.seekTo(f)
    setFrame(f)
  }
  function update(patch) {
    player.current.pause()
    setStory({ ...story, ...patch })
  }
  function edit(patch) {
    if (patch.seconds !== undefined) seek(shot.start + Math.floor((patch.seconds * story.fps) / 2))
    update({ shots: story.shots.map((s, i) => (i === shot.index ? { ...s, ...patch } : s)) })
  }
  function duplicate() {
    const shots = story.shots.slice()
    shots.splice(shot.index + 1, 0, { ...shots[shot.index] })
    update({ shots })
    requestAnimationFrame(() => seek(shot.end))
  }
  function remove() {
    seek(shot.index > 0 ? shots[shot.index - 1].start : 0)
    update({ shots: story.shots.filter((_, i) => i !== shot.index) })
  }
  async function load(event) {
    try {
      const selected = event.target.files[0]
      if (!selected) return
      const next = checkStory(JSON.parse(await selected.text()))
      seek(0)
      setStory(next)
      setError('')
    } catch (err) {
      setError(err.message)
    } finally {
      event.target.value = ''
    }
  }
  async function film() {
    player.current.pause()
    setProgress(0)
    setError('')
    abort.current = new AbortController()
    try {
      const { encode } = await import('./browser-export.js')
      const blob = await encode(story, setProgress, abort.current.signal)
      download(story.title + '.mp4', blob)
    } catch (e) {
      if (e.name !== 'AbortError') setError(e.message)
    } finally {
      setProgress(null)
    }
  }
  const busy = progress !== null
  return (
    <>
      <header>
        <div className="brand">
          <svg viewBox="0 0 36 36" width="33" height="33" aria-hidden="true">
            <rect width="36" height="36" rx="9" fill="#d8522f" />
            <path d="M18 3 Q19 17 33 18 Q19 19 18 33 Q17 19 3 18 Q17 17 18 3Z" fill="#fff5dd" />
          </svg>
          灯岛 <span>STORY STUDIO</span>
        </div>
        <div className="actions">
          <input ref={file} hidden type="file" accept=".json" onChange={load} aria-label="选择分镜 JSON" />
          <button onClick={() => file.current.click()} disabled={busy}>
            导入分镜
          </button>
          <button
            onClick={() =>
              download(
                story.title + '.json',
                new Blob([JSON.stringify(story, null, 2)], { type: 'application/json' }),
              )
            }
            disabled={busy}
          >
            保存 JSON
          </button>
          {busy ? (
            <button className="primary" onClick={() => abort.current.abort()}>
              取消导出 · {progress}%
            </button>
          ) : (
            <button className="primary" onClick={film}>
              ↓ 导出 MP4
            </button>
          )}
        </div>
      </header>
      {error && <p role="alert">{error}</p>}
      <main>
        <section className="movie">
          <div ref={video} className="screen">
            <Player
              ref={player}
              component={Movie}
              inputProps={inputProps}
              compositionWidth={540}
              compositionHeight={960}
              durationInFrames={frames}
              fps={story.fps}
              controls={false}
              clickToPlay
              doubleClickToFullscreen
              style={{ width: '100%', height: '100%' }}
              initiallyMuted
              numberOfSharedAudioTags={0}
              errorFallback={({ error }) => <p role="alert">预览需要 WebGL 2。{error.message}</p>}
            />
          </div>
          <div className="scrub">
            <button onClick={() => player.current.toggle()} aria-label={playing ? '暂停' : '播放'}>
              {playing ? 'Ⅱ' : '▶'}
            </button>
            <input
              type="range"
              min={0}
              max={frames - 1}
              value={frame}
              aria-label="时间轴"
              onChange={(e) => seek(Number(e.target.value))}
            />
            <code>
              {runtime(frame / story.fps)} / {runtime(frames / story.fps)}
            </code>
            <button onClick={() => player.current.requestFullscreen()} aria-label="全屏">
              ⛶
            </button>
          </div>
        </section>
        <section className="edit">
          <div className="heading">
            <div>
              <p className="eyebrow">短片分镜　/　{story.fps} FPS　/　9 : 16</p>
              <h1>{story.title}</h1>
            </div>
            <button
              onClick={() =>
                video.current
                  .querySelector('canvas')
                  ?.toBlob((b) => download(story.title + '-' + frame + '.png', b))
              }
            >
              保存当前帧
            </button>
          </div>
          <fieldset disabled={busy}>
            <div className="scene-colors">
              <label>
                场景
                <select value={story.palette} onChange={(e) => update({ palette: e.target.value })}>
                  {Object.entries(palettes).map(([k, p]) => (
                    <option key={k} value={k}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                外套
                <input type="color" value={story.coat} onChange={(e) => update({ coat: e.target.value })} />
              </label>
            </div>
            <div className="takes">
              {shots.map((s) => (
                <button
                  key={s.index}
                  aria-label={'镜头 ' + (s.index + 1)}
                  aria-pressed={s.index === shot.index}
                  onClick={() => seek(Math.floor((s.start + s.end - 1) / 2))}
                >
                  <b>{pad(s.index + 1)}</b>
                  <span>{s.caption || '无字幕'}</span>
                  <code>{s.seconds}s</code>
                </button>
              ))}
            </div>
            <AnimatedContent key={shot.index} className="tweaks" distance={6}>
              <div className="row">
                <b>镜头 {pad(shot.index + 1)}</b>
                <button className="review" onClick={() => video.current.scrollIntoView({ block: 'center' })}>
                  回看
                </button>
                <button onClick={duplicate} disabled={shots.length >= 60}>
                  复制
                </button>
                <button onClick={remove} disabled={shots.length <= 1}>
                  删除
                </button>
              </div>
              <label>
                字幕
                <input
                  type="text"
                  value={shot.caption}
                  maxLength={36}
                  onChange={(e) => edit({ caption: e.target.value })}
                  onFocus={() => player.current.pause()}
                />
              </label>
              <div className="fields">
                <label>
                  动作
                  <select value={shot.action} onChange={(e) => edit({ action: e.target.value })}>
                    {Object.entries(actions).map(([k, name]) => (
                      <option key={k} value={k}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  时长
                  <Seconds value={shot.seconds} onCommit={(seconds) => edit({ seconds })} />秒
                </label>
              </div>
            </AnimatedContent>
          </fieldset>
          <p className="caption">本机生成 · 540 × 960 · 静音短片</p>
        </section>
      </main>
    </>
  )
}
createRoot(document.getElementById('root')).render(<Studio />)
