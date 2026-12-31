import React, { useEffect, useRef, useState } from 'react'
import { PanelTop, Grid2X2, Eye, MousePointer2, LogOut, Maximize } from 'lucide-react'

export default function Wall() {
  const [devices, setDevices] = useState([])
  const [focus, setFocus] = useState(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [closed, setClosed] = useState(false)
  const ws = useRef(),
    targets = useRef({}),
    urls = useRef({})
  useEffect(
    () => () => {
      ws.current?.close()
      Object.values(urls.current).forEach((url) => URL.revokeObjectURL(url))
    },
    [],
  )
  function connect(e) {
    e.preventDefault()
    const token = e.currentTarget.elements.token.value.trim()
    e.currentTarget.reset()
    setBusy(true)
    const socket = (ws.current = new WebSocket('ws://' + location.host + '/wall'))
    socket.binaryType = 'arraybuffer'
    socket.onopen = () => socket.send(token)
    socket.onmessage = (event) => {
      if (typeof event.data === 'string') {
        const msg = JSON.parse(event.data)
        if (msg.state === 'devices') {
          setDevices(msg.records)
          setNote('')
        }
        if (msg.state === 'error') setNote(msg.text)
        return
      }
      const i = new DataView(event.data).getUint16(0)
      const src = URL.createObjectURL(new Blob([event.data.slice(2)], { type: 'image/jpeg' }))
      if (urls.current[i]) URL.revokeObjectURL(urls.current[i])
      urls.current[i] = src
      if (targets.current[i]) targets.current[i].src = src
    }
    socket.onclose = (event) => {
      setDevices([])
      setBusy(false)
      if (event.code === 4001) setNote('查看码不正确，请核对终端。')
      else {
        setClosed(true)
        setNote('本次多屏查看已结束。')
      }
    }
  }
  function signal(data) {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(data))
  }
  function choose(i) {
    setFocus(i)
    signal(i === null ? { kind: 'overview' } : { kind: 'focus', desk: i })
  }
  function imageClick(i, event) {
    if (focus !== i) {
      choose(i)
      return
    }
    if (!devices[i].control) return
    const r = event.currentTarget.getBoundingClientRect()
    signal({
      kind: 'click',
      desk: i,
      x: (event.clientX - r.left) / r.width,
      y: (event.clientY - r.top) / r.height,
    })
  }
  return (
    <main>
      <header>
        <h1>
          <PanelTop size={25} /> 同窗 · 多屏查看
        </h1>
        {!!devices.length && (
          <button onClick={() => ws.current.close()}>
            <LogOut size={17} />
            全部断开
          </button>
        )}
      </header>
      {!devices.length ? (
        <section className="join">
          {!closed && (
            <>
              <h2>查看已配对的桌面</h2>
              <p>在本机终端里找到一次性查看码。</p>
              <form onSubmit={connect}>
                <input
                  name="token"
                  type="password"
                  placeholder="查看码"
                  aria-label="查看码"
                  className="field"
                  autoComplete="off"
                  required
                />
                <button disabled={busy}>打开多屏查看</button>
              </form>
            </>
          )}
          <p role="status">{note}</p>
        </section>
      ) : (
        <>
          <div className="tools">
            <span>{devices.filter((d) => !d.closed).length} 台在线</span>
            {focus !== null ? (
              <button onClick={() => choose(null)}>
                <Grid2X2 size={15} />
                返回总览
              </button>
            ) : (
              <small>点击画面单独查看</small>
            )}
          </div>
          <p role="status">{note}</p>
          <div className={'mosaic' + (focus === null ? '' : ' focused')}>
            {devices.map((d, i) => (
              <article key={i} hidden={focus !== null && focus !== i}>
                <div className="deskTitle">
                  <strong>
                    {i + 1} · {d.name.replace(/^https?:\/\//, '')}
                  </strong>
                  <span>
                    {d.control ? <MousePointer2 size={14} /> : <Eye size={14} />}
                    {d.control ? '可点击' : '仅查看'}
                  </span>
                  {focus === null ? (
                    <button aria-label={'放大设备 ' + (i + 1)} onClick={() => choose(i)}>
                      <Maximize size={16} />
                    </button>
                  ) : (
                    <select
                      aria-label="显示器"
                      disabled={d.closed || d.paused}
                      value={d.display}
                      onChange={(e) => signal({ kind: 'screen', desk: i, screen: +e.target.value })}
                    >
                      {d.displays.map(([w, h], j) => (
                        <option key={j} value={j + 1}>
                          {j + 1} · {w} × {h}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="wallPlate">
                  {d.closed || d.paused ? (
                    <p>{d.closed ? '已断开' : '共享已暂停'}</p>
                  ) : (
                    <img
                      alt={'设备 ' + (i + 1)}
                      onClick={(e) => imageClick(i, e)}
                      ref={(el) => {
                        targets.current[i] = el
                        if (el && urls.current[i]) el.src = urls.current[i]
                      }}
                    />
                  )}
                </div>
              </article>
            ))}
          </div>
        </>
      )}
    </main>
  )
}
