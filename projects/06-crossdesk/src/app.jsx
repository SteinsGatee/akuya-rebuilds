import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { gsap } from 'gsap'
import Lenis from 'lenis'
import 'lenis/dist/lenis.css'
import '@fontsource-variable/space-grotesk/index.css'
import {
  ArrowRight,
  Monitor,
  Keyboard,
  MousePointer2,
  LogOut,
  ShieldCheck,
  Eye,
  PanelTop,
  LockKeyhole,
} from 'lucide-react'
import './style.css'

// Adapted from the React Bits AnimatedContent interaction for a single view
// with no scroll trigger. The CSS layout stays usable with motion disabled.
function AnimatedContent({ children }) {
  const ref = useRef()
  useEffect(() => {
    const media = gsap.matchMedia()
    media.add('(prefers-reduced-motion:no-preference)', () => {
      const lenis = new Lenis({ autoRaf: true })
      gsap.from(ref.current, { y: 10, opacity: 0.5, duration: 0.45, ease: 'expo.out' })
      return () => lenis.destroy()
    })
    return () => media.revert()
  }, [])
  return <div ref={ref}>{children}</div>
}

const messages = {
  4001: '连接码不对，或已有另一台设备在连接。',
  4002: '共享方拒绝了这次请求。',
  4010: '共享中断，请在共享端查看录屏权限。',
}
function App() {
  const [status, setStatus] = useState('idle')
  const [message, setMessage] = useState('')
  const [screen, setScreen] = useState(null)
  const [stats, setStats] = useState(null)
  const [paused, setPaused] = useState(false)
  const socket = useRef(null),
    viewer = useRef(null),
    entry = useRef(null)
  const interactive = screen?.control && !paused
  const pending = status === 'connecting' || status === 'pending'
  useEffect(() => {
    function unload() {
      socket.current?.close()
    }
    window.addEventListener('pagehide', unload)
    return () => {
      window.removeEventListener('pagehide', unload)
      unload()
    }
  }, [])

  function connect(e) {
    e.preventDefault()
    const code = entry.current.value.trim()
    if (!code || pending) return
    setMessage('')
    setPaused(false)
    setStatus('connecting')
    const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/desk')
    socket.current = ws
    let currentURL
    ws.onopen = () => {
      ws.send(code)
      entry.current.value = ''
    }
    ws.onmessage = (event) => {
      if (event.data instanceof Blob) {
        if (!viewer.current) return
        const img = viewer.current
        if (currentURL) URL.revokeObjectURL(currentURL)
        currentURL = URL.createObjectURL(event.data)
        img.src = currentURL
        return
      }
      const data = JSON.parse(event.data)
      if (data.state === 'practice') {
        setStats(data)
        return
      }
      setStatus(data.state)
      if (data.state === 'active') setScreen(data)
    }
    ws.onclose = (e) => {
      if (currentURL) URL.revokeObjectURL(currentURL)
      socket.current = null
      setScreen(null)
      setStats(null)
      setStatus('idle')
      setMessage(messages[e.code] || (e.code === 1000 ? '本次共享已结束。' : '连接已断开，请检查共享端。'))
    }
  }
  function send(data) {
    const ws = socket.current
    if (interactive && ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data))
  }
  function move(e) {
    const rect = e.currentTarget.getBoundingClientRect()
    const unit = (v) => Math.min(1, Math.max(0, v))
    send({
      kind: 'move',
      x: unit((e.clientX - rect.left) / rect.width),
      y: unit((e.clientY - rect.top) / rect.height),
    })
  }
  function point(e, down) {
    if (!interactive) return
    if (down) {
      e.preventDefault()
      e.currentTarget.focus()
      e.currentTarget.setPointerCapture(e.pointerId)
    }
    move(e)
    send({ kind: 'button', value: e.button, down })
  }
  function keyboard(e, down) {
    if (e.key === 'Tab' || !interactive) return
    if (e.key === 'Escape') {
      viewer.current.blur()
      return
    }
    e.preventDefault()
    if (!e.repeat) send({ kind: 'key', value: e.key, down })
  }
  function clear() {
    send({ kind: 'reset' })
  }
  function disconnect() {
    clear()
    socket.current?.close(1000)
  }
  return (
    <main>
      <header>
        <h1>
          <PanelTop size={26} />
          同窗
        </h1>
        {screen ? (
          <button onClick={disconnect}>
            <LogOut size={17} />
            结束共享
          </button>
        ) : (
          <span>
            <ShieldCheck size={18} />
            单次连接
          </span>
        )}
      </header>
      {!screen ? (
        <AnimatedContent>
          <section className="join">
            <svg aria-hidden="true" viewBox="0 0 250 140">
              <g stroke="currentColor" strokeWidth="3" strokeLinejoin="round" fill="#142a28">
                <path d="M52 118h90M98 102v16" />
                <rect x="20" y="14" width="154" height="86" rx="7" />
                <path d="M20 34h154M30 24h6m7 0h6M109 51h2m10 0h2m10 0h2" />
                <rect x="142" y="48" width="77" height="83" rx="9" fill="#c1ecce" />
                <path d="M172 120h17" stroke="#132823" />
                <path d="M98 75q32 26 65 0m-13-1 15-2-4 15" fill="none" stroke="#df7f4a" />
              </g>
            </svg>
            <h2>连接共享桌面</h2>
            <p>
              在共享电脑的终端里找到连接码。
              <br />
              输入后，等对方同意就能看到屏幕。
            </p>
            <form onSubmit={connect}>
              <label htmlFor="code">一次性连接码</label>
              <div className="field">
                <LockKeyhole size={18} />
                <input
                  id="code"
                  type="password"
                  autoComplete="off"
                  placeholder="粘贴连接码"
                  required
                  ref={entry}
                  disabled={pending}
                />
              </div>
              {pending ? (
                <button type="button" onClick={disconnect}>
                  取消请求
                </button>
              ) : (
                <button type="submit">
                  请求连接 <ArrowRight size={20} />
                </button>
              )}
            </form>
            <p role="status">
              {status === 'connecting' ? '正在连接…' : pending ? '正在等待对方确认…' : message}
            </p>
          </section>
        </AnimatedContent>
      ) : (
        <section className="session">
          <div className="tools">
            <span>
              <Monitor size={18} />
              {screen.demo ? '练习桌面' : '主屏幕'}{' '}
              <small>
                {screen.width} × {screen.height}
              </small>
            </span>
            {screen.control ? (
              <button
                onClick={() => {
                  clear()
                  setPaused(!paused)
                }}
              >
                {paused ? <MousePointer2 size={16} /> : <Eye size={16} />}
                {paused ? '恢复控制' : '切换只读'}
              </button>
            ) : (
              <span>
                <Eye size={17} />
                只读
              </span>
            )}
          </div>
          <div className="surface" data-lenis-prevent={interactive ? '' : undefined}>
            <img
              ref={viewer}
              alt="共享桌面"
              tabIndex={interactive ? 0 : -1}
              className={interactive ? 'touch' : ''}
              draggable="false"
              onPointerMove={move}
              onPointerDown={(e) => point(e, true)}
              onPointerUp={(e) => point(e, false)}
              onKeyDown={(e) => keyboard(e, true)}
              onKeyUp={(e) => keyboard(e, false)}
              onPointerCancel={clear}
              onBlur={clear}
              onContextMenu={(e) => e.preventDefault()}
              onWheel={(e) => {
                if (interactive) send({ kind: 'wheel', delta: -Math.sign(e.deltaY) })
              }}
            />
          </div>
          <div className="caption">
            {interactive ? (
              <span>
                <Keyboard size={17} />
                点击画面后输入，按 Esc 退出控制区。
              </span>
            ) : (
              <span>只读模式，不传输按键或指针操作。</span>
            )}
            {stats && <output>练习点击 {stats.clicks} 次</output>}
          </div>
        </section>
      )}
    </main>
  )
}

createRoot(document.getElementById('root')).render(<App />)
