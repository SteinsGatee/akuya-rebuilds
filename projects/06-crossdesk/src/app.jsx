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
import {
  Camera,
  Clipboard,
  Copy,
  Expand,
  Folder,
  Pause,
  Send,
  Settings2,
  Volume2,
  VolumeX,
  Wifi,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import Exchange, { download } from './Exchange'
import Wall from './Wall'
import { negotiate } from './rtc'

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
  const [mode, setMode] = useState('JPEG')
  const [tab, setTab] = useState('')
  const [zoom, setZoom] = useState(1)
  const [sound, setSound] = useState(false)
  const [note, setNote] = useState('')
  const [text, setText] = useState('')
  const [rtt, setRtt] = useState(null)
  const [busy, setBusy] = useState(false)
  const peer = useRef(null),
    video = useRef(null),
    surface = useRef(null),
    keys = useRef(new Map())
  const connected = !!screen
  useEffect(() => {
    if (!connected) return
    function ping() {
      signal({ kind: 'ping', sent: performance.now() })
    }
    ping()
    const t = setInterval(ping, 3000)
    const release = () => signal({ kind: 'reset' })
    window.addEventListener('blur', release)
    return () => {
      clearInterval(t)
      window.removeEventListener('blur', release)
    }
  }, [connected])
  function signal(data) {
    const ws = socket.current
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data))
  }
  async function selectMode(value) {
    setNote('')
    setBusy(true)
    peer.current?.close()
    peer.current = null
    if (video.current) video.current.srcObject = null
    if (value === 'JPEG') {
      signal({ kind: 'jpeg' })
      setMode(value)
      setBusy(false)
      return
    }
    try {
      peer.current = await negotiate(
        socket.current,
        value,
        screen.audio,
        (stream) => {
          if (video.current) video.current.srcObject = stream
        },
        setNote,
      )
      setMode(value)
    } catch (error) {
      setNote(error.message)
      setBusy(false)
    }
  }
  function openTab(name) {
    setTab(tab === name ? '' : name)
    setNote('')
  }
  const socket = useRef(null),
    viewer = useRef(null),
    entry = useRef(null)
  const interactive = screen?.control && !paused
  const pending = status === 'connecting' || status === 'pending'
  useEffect(() => {
    function unload() {
      peer.current?.close()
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
    ws.binaryType = 'arraybuffer'
    let currentURL
    ws.onopen = () => {
      ws.send(code)
      entry.current.value = ''
    }
    ws.onmessage = (event) => {
      if (event.data instanceof ArrayBuffer) {
        if (new Uint8Array(event.data)[0] === 137) {
          download(new Blob([event.data], { type: 'image/png' }), 'desktop.png')
          return
        }
        if (!viewer.current) return
        const img = viewer.current
        if (currentURL) URL.revokeObjectURL(currentURL)
        currentURL = URL.createObjectURL(new Blob([event.data], { type: 'image/jpeg' }))
        img.src = currentURL
        return
      }
      const data = JSON.parse(event.data)
      if (data.state === 'practice') {
        setStats(data)
        return
      }
      if (data.state === 'pong') {
        setRtt(Math.round(performance.now() - data.sent))
        return
      }
      if (data.state === 'clipboard') {
        setText(data.text)
        setNote('已取回共享端文字')
        return
      }
      if (data.state === 'error' || data.state === 'notice') {
        setNote(data.text)
        setBusy(false)
        return
      }
      if (data.state === 'answer') {
        peer.current
          ?.setRemoteDescription({ type: 'answer', sdp: data.sdp })
          .then(() => setBusy(false))
          .catch((err) => {
            setNote(err.message)
            setBusy(false)
          })
        return
      }
      if (data.state === 'active' || data.state === 'settings') {
        setScreen(data)
        if (data.paused) {
          setTab('')
          setText('')
        }
        if (!data.control) {
          setPaused(false)
          keys.current.clear()
        }
        setStatus('active')
      } else if (data.state === 'pending') {
        setStatus('pending')
      }
    }
    ws.onclose = (e) => {
      if (currentURL) URL.revokeObjectURL(currentURL)
      socket.current = null
      peer.current?.close()
      peer.current = null
      keys.current.clear()
      setBusy(false)
      setMode('JPEG')
      setZoom(1)
      setTab('')
      setSound(false)
      setText('')
      setRtt(null)
      setNote('')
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
      e.currentTarget.blur()
      return
    }
    e.preventDefault()
    if (e.repeat) return
    const value = down ? e.key : keys.current.get(e.code) || e.key
    if (down) keys.current.set(e.code, value)
    else keys.current.delete(e.code)
    send({ kind: 'key', value, down })
  }
  function clear() {
    keys.current.clear()
    send({ kind: 'reset' })
  }
  function disconnect() {
    clear()
    socket.current?.close(1000)
  }
  const initialWidth = screen?.width || 0
  const displayStyle = screen
    ? {
        width:
          'min(' +
          initialWidth * zoom +
          'px, ' +
          92 * zoom +
          'vw, calc((100dvh - var(--chrome,275px)) * ' +
          (zoom * screen.width) / screen.height +
          '))',
        maxWidth: 'none',
        maxHeight: 'none',
      }
    : {}
  const displayProps = {
    tabIndex: interactive ? 0 : -1,
    className: interactive ? 'touch' : '',
    draggable: false,
    onPointerMove: move,
    onPointerDown: (e) => point(e, true),
    onPointerUp: (e) => point(e, false),
    onKeyDown: (e) => keyboard(e, true),
    onKeyUp: (e) => keyboard(e, false),
    onPointerCancel: clear,
    onBlur: clear,
    onContextMenu: (e) => e.preventDefault(),
    onWheel: (e) => {
      if (interactive) send({ kind: 'wheel', delta: -Math.sign(e.deltaY) })
    },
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
          <nav className="actions" aria-label="查看工具">
            <button
              aria-label="画面设置"
              aria-pressed={tab === 'settings'}
              onClick={() => openTab('settings')}
            >
              <Settings2 size={17} />
              <em>画面</em>
            </button>
            <button
              aria-label="缩小"
              disabled={zoom <= 0.5}
              onClick={() => setZoom(Math.max(0.5, zoom - 0.25))}
            >
              <ZoomOut size={18} />
            </button>
            <button aria-label="重置缩放" onClick={() => setZoom(1)}>
              {zoom * 100}%
            </button>
            <button aria-label="放大" disabled={zoom >= 3} onClick={() => setZoom(Math.min(3, zoom + 0.25))}>
              <ZoomIn size={18} />
            </button>
            <button
              aria-label="全屏查看"
              onClick={() => surface.current.requestFullscreen().catch((e) => setNote(e.message))}
            >
              <Expand size={17} />
            </button>
            <button
              disabled={screen.paused}
              aria-label="保存截图"
              onClick={() => signal({ kind: 'snapshot' })}
            >
              <Camera size={17} />
            </button>
            {screen.audio && mode !== 'JPEG' && (
              <button aria-label="远端声音" aria-pressed={sound} onClick={() => setSound(!sound)}>
                {sound ? <Volume2 size={17} /> : <VolumeX size={17} />}
              </button>
            )}
            {(screen.clipboard || interactive) && (
              <button
                disabled={screen.paused}
                aria-pressed={tab === 'text'}
                aria-label="文字输入"
                onClick={() => openTab('text')}
              >
                <Clipboard size={17} />
                <em>文字</em>
              </button>
            )}
            {screen.files && (
              <button aria-pressed={tab === 'files'} aria-label="共享文件" onClick={() => openTab('files')}>
                <Folder size={17} />
                <em>文件</em>
              </button>
            )}
            <small className="network">
              <Wifi size={15} /> {mode} · {rtt ?? '—'} ms
            </small>
          </nav>
          {tab === 'settings' && (
            <section className="preferences">
              <label>
                传输
                <select
                  aria-label="传输"
                  disabled={busy || screen.paused}
                  value={mode}
                  onChange={(e) => selectMode(e.target.value)}
                >
                  <option>JPEG</option>
                  <option>VP8</option>
                  <option>H264</option>
                </select>
              </label>
              <label>
                显示器
                <select
                  aria-label="显示器"
                  disabled={screen.paused}
                  value={screen.screen}
                  onChange={(e) => signal({ kind: 'settings', screen: +e.target.value })}
                >
                  {screen.displays.map(([w, h], i) => (
                    <option key={i} value={i}>
                      {i + 1} · {w} × {h}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                画质
                <select
                  aria-label="画质"
                  value={screen.quality}
                  onChange={(e) => signal({ kind: 'settings', quality: +e.target.value })}
                >
                  <option value="50">流畅</option>
                  <option value="78">标准</option>
                  <option value="92">高清</option>
                </select>
              </label>
              <label>
                帧率
                <select
                  aria-label="帧率"
                  value={screen.fps}
                  onChange={(e) => signal({ kind: 'settings', fps: +e.target.value })}
                >
                  {[5, 10, 20, 30].map((v) => (
                    <option key={v} value={v}>
                      {v} FPS
                    </option>
                  ))}
                </select>
              </label>
            </section>
          )}
          {tab === 'text' && !screen.paused && (
            <div className="sendtext">
              <input
                aria-label="传输文字"
                placeholder="输入一行文字"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              {interactive && (
                <button
                  disabled={!text || text.length > 256}
                  onClick={() => {
                    send({ kind: 'text', text })
                    setText('')
                  }}
                >
                  <Send size={16} />
                  输入到窗口
                </button>
              )}
              {screen.clipboard && <button onClick={() => signal({ kind: 'clipboard' })}>读取剪贴板</button>}
              {screen.clipboard && interactive && (
                <button onClick={() => send({ kind: 'clipboard', text })}>
                  <Copy size={15} />
                  写入剪贴板
                </button>
              )}
            </div>
          )}
          {tab === 'files' && screen.files && <Exchange token={screen.files} />}
          {note && (
            <p className="statusNote" role="status">
              {note}
            </p>
          )}
          <div className="surface" ref={surface} data-lenis-prevent={interactive ? '' : undefined}>
            {screen.paused && (
              <p>
                <Pause size={18} /> 共享方已暂停
              </p>
            )}
            <img
              {...displayProps}
              ref={viewer}
              alt="共享桌面"
              hidden={screen.paused || mode !== 'JPEG'}
              style={displayStyle}
            />
            <video
              {...displayProps}
              ref={video}
              aria-label="实时视频"
              autoPlay
              playsInline
              muted={!sound}
              hidden={screen.paused || mode === 'JPEG'}
              style={displayStyle}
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

createRoot(document.getElementById('root')).render(
  location.hash === '#wall' ? (
    <AnimatedContent>
      <Wall />
    </AnimatedContent>
  ) : (
    <App />
  ),
)
