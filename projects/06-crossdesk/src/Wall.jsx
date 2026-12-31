import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  PanelTop,
  Grid2X2,
  Eye,
  MousePointer2,
  LogOut,
  Maximize,
  FolderInput,
  FileUp,
  Search,
  X,
} from 'lucide-react'
import { DeskView } from './DeskView.jsx'

const stages = {
  local: '本机准备',
  waiting: '等待主机确认',
  accepted: '主机已同意',
  sending: '投递中',
  done: '已收件',
  failed: '失败',
  rejected: '已拒绝',
  cancelled: '已取消',
}
const running = (r) => ['local', 'waiting', 'accepted', 'sending'].includes(r.phase)
const size = (n) =>
  n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB'
const title = (d) => d.alias || d.name.replace(/^https?:\/\//, '')

function Modal({ children, close, label }) {
  const ref = useRef()
  useEffect(() => {
    const node = ref.current
    node.showModal()
    return () => node.close()
  }, [])
  return (
    <dialog className="wall-dialog" ref={ref} onCancel={close} data-lenis-prevent>
      <div className="wall-row">
        <h2>{label}</h2>
        <button aria-label="关闭" onClick={close}>
          <X size={18} />
        </button>
      </div>
      {children}
    </dialog>
  )
}

function EditGroup({ targets, devices, profiles, update, close }) {
  const [name, alias] = useState(targets.length === 1 ? targets[0].alias || '' : '')
  const [group, change] = useState(targets[0]?.group || '')
  const [note, message] = useState('')
  const file = useRef(null)
  const save = () => {
    const next = { ...profiles }
    for (const d of targets)
      next[d.name] = { group: group.trim(), alias: targets.length === 1 ? name.trim() : d.alias || '' }
    update(next)
  }
  const exportGroups = () => {
    const data = devices.map((d) => ({ address: d.name, name: d.alias || '', group: d.group || '' }))
    const a = document.createElement('a')
    a.download = '同窗分组.json'
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 3000)
  }
  async function read(e) {
    const source = e.target.files[0]
    if (!source) return
    try {
      const data = JSON.parse(await source.text())
      if (!Array.isArray(data)) throw new Error()
      const names = new Set(devices.map((d) => d.name))
      const result = { ...profiles }
      let hits = 0
      for (const item of data)
        if (names.has(item.address)) {
          if (
            typeof item.name !== 'string' ||
            typeof item.group !== 'string' ||
            item.name.length > 40 ||
            item.group.length > 20
          )
            throw new Error()
          result[item.address] = { alias: item.name, group: item.group }
          hits++
        }
      if (!hits) {
        message('没有匹配本次已配对的地址。')
        return
      }
      update(result)
    } catch {
      message('请导入由同窗导出的分组 JSON。')
    } finally {
      e.target.value = ''
    }
  }
  return (
    <Modal label="设备分组" close={close}>
      {targets.length > 0 ? (
        <>
          <p>
            已选 {targets.length} 台 · {targets.map(title).join('、')}
          </p>
          {targets.length === 1 && (
            <label>
              设备名称
              <input
                value={name}
                maxLength={40}
                onChange={(e) => alias(e.target.value)}
                placeholder="给设备取个名字"
              />
            </label>
          )}
          <label>
            组名
            <input
              value={group}
              list="group-names"
              onChange={(e) => change(e.target.value)}
              maxLength={20}
              placeholder="留空移出分组"
            />
          </label>
          <datalist id="group-names">
            {[...new Set(devices.map((d) => d.group).filter(Boolean))].map((v) => (
              <option key={v} value={v} />
            ))}
          </datalist>
          <button className="wall-primary" onClick={save}>
            应用分组
          </button>
        </>
      ) : (
        <p>在总览勾选设备后可命名或调整分组。</p>
      )}
      <div className="wall-row">
        <input type="file" accept=".json" aria-label="选择分组 JSON" hidden ref={file} onChange={read} />
        <button onClick={() => file.current.click()}>导入分组</button>
        <button onClick={exportGroups}>导出分组</button>
      </div>
      <p>{note || '分组清单只含地址、名称和组名。导入只匹配本次已配对的设备。'}</p>
    </Modal>
  )
}

function Dispatch({ targets, close, begin }) {
  const [files, change] = useState([])
  const total = files.reduce((s, f) => s + f.size, 0)
  const invalid =
    files.length > 16 ||
    total > 128 * 1024 * 1024 ||
    new Set(files.map((f) => f.name.toLowerCase())).size !== files.length
  return (
    <Modal label="投递到练习设备" close={close}>
      <p>每台主机都要在自己的终端确认。等待期间文件只会暂存在本机。</p>
      <ul>
        {targets.map((d) => (
          <li key={d.name}>
            <b>{title(d)}</b> <small>{d.name}</small>
          </li>
        ))}
      </ul>
      <label>
        准备发送的文件
        <input type="file" multiple aria-label="选择投递文件" onChange={(e) => change([...e.target.files])} />
      </label>
      <ul>
        {files.map((f, i) => (
          <li key={i}>
            {f.name} · {size(f.size)}
          </li>
        ))}
      </ul>
      <p role="status">
        {invalid ? '每批最多 16 个不重名文件，合计 128 MiB。' : files.length + ' 个文件 · ' + size(total)}
      </p>
      <button
        className="wall-primary"
        disabled={!files.length || invalid || !targets.length || targets.some((d) => !d.inbox)}
        onClick={() => begin(targets, files)}
      >
        确认投递给 {targets.length} 台
      </button>
    </Modal>
  )
}

export default function Wall() {
  const [records, setDevices] = useState([])
  const [profiles, profile] = useState({})
  const [group, filter] = useState('')
  const [availability, available] = useState('any')
  const [search, query] = useState('')
  const [selected, pick] = useState([])
  const [modal, show] = useState('')
  const [jobs, setJobs] = useState({})
  const [focus, setFocus] = useState(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [closed, setClosed] = useState(false)
  const ws = useRef(),
    targets = useRef({}),
    urls = useRef({}),
    payload = useRef(null)
  const devices = useMemo(
    () => records.map((d, index) => ({ ...d, index, ...profiles[d.name] })),
    [records, profiles],
  )
  const groups = [...new Set(devices.map((d) => d.group).filter(Boolean))]
  const matches = devices.filter(
    (d) =>
      (!group || d.group === group) &&
      (availability === 'any' ||
        (availability === 'inbox'
          ? d.inbox
          : availability === 'active'
            ? !d.closed && !d.paused
            : d.paused || d.closed)) &&
      [d.name, d.alias, d.group]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  )
  const visible = matches.map((d) => d.index)
  const chosen = matches.filter((d) => selected.includes(d.index))
  const snapshot = visible.join(',')
  const transferring = Object.values(jobs).some(running)
  useEffect(() => {
    if (records.length) {
      pick((ids) => ids.filter((i) => visible.includes(i)))
      signal({ kind: 'visible', desks: visible })
    }
  }, [snapshot])
  useEffect(
    () => () => {
      ws.current?.close()
      Object.values(urls.current).forEach((link) => URL.revokeObjectURL(link))
    },
    [],
  )

  function signal(data) {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(data))
  }
  function markAll(patch) {
    setJobs((current) =>
      Object.fromEntries(
        Object.entries(current).map(([key, row]) => [key, running(row) ? { ...row, ...patch } : row]),
      ),
    )
  }
  function connect(e) {
    e.preventDefault()
    const token = e.currentTarget.elements.token.value.trim()
    e.currentTarget.reset()
    setBusy(true)
    const socket = (ws.current = new WebSocket('ws://' + location.host + '/wall'))
    socket.binaryType = 'arraybuffer'
    socket.onopen = () => socket.send(token)
    socket.onmessage = async (event) => {
      if (typeof event.data !== 'string') {
        const i = new DataView(event.data).getUint16(0)
        const src = URL.createObjectURL(new Blob([event.data.slice(2)], { type: 'image/jpeg' }))
        if (urls.current[i]) URL.revokeObjectURL(urls.current[i])
        urls.current[i] = src
        if (targets.current[i]) targets.current[i].src = src
        return
      }
      const msg = JSON.parse(event.data)
      if (msg.state === 'devices') {
        setDevices(msg.records)
        setNote('')
        for (const [i, d] of msg.records.entries())
          if ((d.paused || d.closed) && urls.current[i]) {
            URL.revokeObjectURL(urls.current[i])
            delete urls.current[i]
          }
      }
      if (msg.state === 'read-more') {
        const content = payload.current
        if (!content) return
        markAll({ id: msg.id, loaded: msg.received })
        const chunk = await content.slice(msg.received, msg.received + msg.limit).arrayBuffer()
        if (payload.current !== content || socket.readyState !== WebSocket.OPEN) return
        const data = new Uint8Array(chunk.byteLength + 4)
        new DataView(data.buffer).setUint32(0, msg.id)
        data.set(new Uint8Array(chunk), 4)
        socket.send(data)
      }
      if (msg.state === 'progress') {
        payload.current = null
        setJobs((all) => ({ ...all, [msg.desk]: { ...all[msg.desk], ...msg } }))
      }
      if (msg.state === 'withdrawn') {
        payload.current = null
        markAll({ phase: 'cancelled' })
      }
      if (msg.state === 'error') {
        setNote(msg.text)
        if (payload.current) {
          payload.current = null
          markAll({ phase: 'failed', text: msg.text })
        }
      }
    }
    socket.onclose = (event) => {
      payload.current = null
      setDevices([])
      setBusy(false)
      show('')
      if (event.code === 4001) setNote('查看码不正确，请核对终端。')
      else {
        setClosed(true)
        setNote('本次多屏查看已结束。')
      }
    }
  }
  function begin(destinations, files) {
    const list = files.map((f) => ({ name: f.name, size: f.size }))
    const desks = destinations.map((d) => d.index)
    payload.current = new Blob(files)
    setJobs(
      Object.fromEntries(
        destinations.map((d) => [
          d.index,
          { phase: 'local', received: 0, total: payload.current.size, name: title(d) },
        ]),
      ),
    )
    signal({ kind: 'deliver', desks, files: list })
    setNote('本批 ' + files.map((f) => f.name).join('、'))
    show('')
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
    const x = (event.clientX - r.left) / r.width,
      y = (event.clientY - r.top) / r.height
    if (x >= 0 && y >= 0 && x <= 1 && y <= 1) signal({ kind: 'click', desk: i, x, y })
  }
  function close() {
    show('')
  }
  const inboxReady = chosen.length > 0 && chosen.every((d) => d.inbox)
  return (
    <main className="device-wall">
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
          {focus === null ? (
            <div className="toolbar-wall">
              <div className="wall-row">
                <span className="online">{devices.filter((d) => !d.closed).length} 台在线</span>
                <label className="wall-search">
                  <Search size={15} />
                  <input
                    type="search"
                    aria-label="搜索设备"
                    placeholder="名称、地址或组名"
                    value={search}
                    onChange={(e) => query(e.target.value)}
                  />
                </label>
                <select aria-label="筛选分组" value={group} onChange={(e) => filter(e.target.value)}>
                  <option value="">全部分组</option>
                  {groups.map((g) => (
                    <option key={g}>{g}</option>
                  ))}
                </select>
                <select
                  aria-label="筛选状态"
                  value={availability}
                  onChange={(e) => available(e.target.value)}
                >
                  <option value="any">全部状态</option>
                  <option value="active">正在共享</option>
                  <option value="inbox">可收件</option>
                  <option value="off">暂停或离线</option>
                </select>
                <button onClick={() => show('group')}>
                  <FolderInput size={16} />
                  设备分组
                </button>
              </div>
              <div className="wall-row">
                <button
                  disabled={!visible.length}
                  onClick={() => pick(chosen.length === visible.length ? [] : visible)}
                >
                  {chosen.length && chosen.length === visible.length ? '取消全选' : '全选当前'}
                </button>
                <span>
                  已选 {chosen.length} / {visible.length} 台
                </span>
                <small>
                  {!chosen.length
                    ? '点画面查看，勾选设备后可分组'
                    : inboxReady
                      ? '收件主机将逐台确认'
                      : '请只选已启用收件的练习桌面'}
                </small>
                <button
                  className="wall-primary"
                  disabled={!inboxReady || transferring}
                  onClick={() => show('send')}
                >
                  <FileUp size={16} />
                  投递文件
                </button>
              </div>
            </div>
          ) : (
            <div className="tools">
              <span>{devices.filter((d) => !d.closed).length} 台在线</span>
              <button onClick={() => choose(null)}>
                <Grid2X2 size={15} />
                返回总览
              </button>
            </div>
          )}
          {modal === 'group' && (
            <EditGroup
              devices={devices}
              targets={chosen}
              profiles={profiles}
              close={close}
              update={(next) => {
                profile(next)
                filter('')
                pick([])
                close()
              }}
            />
          )}
          {modal === 'send' && <Dispatch targets={chosen} close={close} begin={begin} />}
          <p role="status">{note}</p>
          {Object.keys(jobs).length > 0 && (
            <section className="delivery" aria-label="投递进度">
              {Object.entries(jobs).map(([i, row]) => (
                <div key={i} data-phase={row.phase} className="transfer">
                  <b>{row.name}</b>
                  <span>{stages[row.phase]}</span>
                  <progress
                    value={
                      row.phase === 'done'
                        ? 1
                        : row.total
                          ? (row.phase === 'local' ? row.loaded || 0 : row.received) / row.total
                          : 0
                    }
                    max="1"
                    aria-label={row.name + ' 进度'}
                  />
                  <small>
                    {size(row.received)} / {size(row.total)}　{row.text}
                  </small>
                  {running(row) && row.id && (
                    <button
                      aria-label={'取消设备 ' + (+i + 1) + ' 投递'}
                      onClick={() => signal({ kind: 'cancel', id: row.id, desk: +i })}
                    >
                      {row.phase === 'local' ? '取消本批' : '取消'}
                    </button>
                  )}
                </div>
              ))}
              {!transferring && (
                <button
                  onClick={() => {
                    setJobs({})
                    setNote('')
                  }}
                >
                  收起结果
                </button>
              )}
            </section>
          )}
          {!matches.length && focus === null && <p>没有匹配的设备。</p>}
          <div className={'mosaic' + (focus === null ? '' : ' focused')}>
            {devices.map((d, i) => (
              <article key={i} hidden={focus === null ? !visible.includes(i) : focus !== i}>
                <div className="deskTitle">
                  {focus === null && (
                    <input
                      type="checkbox"
                      aria-label={'选择设备 ' + (i + 1)}
                      checked={selected.includes(i)}
                      onChange={(e) =>
                        pick(e.target.checked ? [...selected, i] : selected.filter((k) => k !== i))
                      }
                    />
                  )}
                  <strong title={d.name}>
                    {i + 1} · {title(d)}
                    {d.group && <small>　{d.group}</small>}
                  </strong>
                  <span>
                    {d.control ? <MousePointer2 size={14} /> : <Eye size={14} />}
                    {d.control ? '可点击' : '仅查看'}
                  </span>
                  {d.inbox && <small className="inbox">可收件</small>}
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
                {d.closed || d.paused ? (
                  <div className="wallPlate">
                    <p>{d.closed ? '已断开' : '共享已暂停'}</p>
                  </div>
                ) : (
                  <DeskView
                    key={d.display}
                    number={i + 1}
                    focused={focus === i}
                    clickable={d.control}
                    activate={(e) => imageClick(i, e)}
                    connect={(node) => {
                      targets.current[i] = node
                      if (node && urls.current[i] && node.src !== urls.current[i]) node.src = urls.current[i]
                    }}
                  />
                )}
              </article>
            ))}
          </div>
        </>
      )}
    </main>
  )
}
