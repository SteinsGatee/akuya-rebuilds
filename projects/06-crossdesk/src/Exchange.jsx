import React, { useState, useEffect, useRef } from 'react'
import { Upload, Download, Folder, File, ArrowUp, FolderPlus, RefreshCw, X } from 'lucide-react'

function endpoint(path) {
  return '/files?' + new URLSearchParams({ path })
}
export function download(blob, name) {
  const link = document.createElement('a')
  const src = URL.createObjectURL(blob)
  link.href = src
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(src), 2000)
}
function size(n) {
  if (n < 1024) return n + ' B'
  return n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB'
}
export default function Exchange({ token }) {
  const [folder, setFolder] = useState('')
  const [files, setFiles] = useState([])
  const [progress, setProgress] = useState(null)
  const [state, setState] = useState('')
  const [creating, setCreating] = useState(false)
  const load = useRef(null),
    input = useRef(null),
    navigation = useRef(null)
  const [loading, setLoading] = useState(false)
  const headers = { Authorization: 'Bearer ' + token }
  const join = (name) => (folder ? folder + '/' + name : name)
  async function refresh(path) {
    const nav = new AbortController()
    navigation.current?.abort()
    navigation.current = nav
    setLoading(true)
    setFolder(path)
    setFiles([])
    try {
      const res = await fetch(endpoint(path), { headers, cache: 'no-store', signal: nav.signal })
      if (!res.ok) throw Error(await res.text())
      const { entries } = await res.json()
      if (!nav.signal.aborted) setFiles(entries)
      setCreating(false)
    } catch (error) {
      if (!nav.signal.aborted) setState(error.message)
    } finally {
      if (navigation.current === nav) setLoading(false)
    }
  }
  useEffect(() => {
    refresh('')
    return () => {
      load.current?.abort()
      navigation.current?.abort()
    }
  }, [token])
  async function mkdir(e) {
    e.preventDefault()
    const name = new FormData(e.currentTarget).get('name').trim()
    if (!name || name.includes('/')) {
      setState('请输入一个文件夹名称')
      return
    }
    const res = await fetch(endpoint(join(name)), { method: 'POST', headers })
    if (!res.ok) {
      setState(await res.text())
      return
    }
    setState('已创建 ' + name)
    refresh(folder)
  }
  async function transfer(name, content) {
    if (load.current) return
    const xhr = new XMLHttpRequest()
    load.current = xhr
    setState('')
    setProgress({ name, pct: 0 })
    xhr.open(content ? 'PUT' : 'GET', endpoint(join(name)))
    xhr.setRequestHeader('Authorization', headers.Authorization)
    xhr.responseType = 'blob'
    const reporter = content ? xhr.upload : xhr
    reporter.onprogress = (e) =>
      setProgress({ name, pct: e.total ? Math.floor((100 * e.loaded) / e.total) : 0 })
    try {
      await new Promise((resolve, reject) => {
        xhr.onload = resolve
        xhr.onabort = () => reject(Error('传输已取消'))
        xhr.onerror = () => reject(Error('连接中断'))
        xhr.send(content || null)
      })
      if (xhr.status >= 400) throw Error(await xhr.response.text())
      if (!content) download(xhr.response, name)
      else await refresh(folder)
      setState('已完成 ' + name)
    } catch (error) {
      setState(error.message)
    } finally {
      setProgress(null)
      load.current = null
    }
  }
  return (
    <div
      className="exchange"
      data-lenis-prevent
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        const file = e.dataTransfer.files[0]
        if (file && !loading) transfer(file.name, file)
      }}
    >
      <div className="filebar">
        <button
          disabled={!folder || !!progress}
          aria-label="上级目录"
          onClick={() => refresh(folder.split('/').slice(0, -1).join('/'))}
        >
          <ArrowUp size={16} />
        </button>
        <strong>共享目录{folder ? '/' + folder : ''}</strong>
        <button aria-label="刷新目录" onClick={() => refresh(folder)}>
          <RefreshCw size={15} />
        </button>
        <button
          disabled={loading || !!progress}
          aria-label="新建文件夹"
          onClick={() => setCreating(!creating)}
        >
          <FolderPlus size={16} />
        </button>
        <button disabled={loading || !!progress} onClick={() => input.current.click()}>
          <Upload size={16} />
          上传文件
        </button>
        <input
          disabled={loading}
          hidden
          type="file"
          ref={input}
          aria-label="选择文件"
          onChange={(e) => {
            const file = e.target.files[0]
            if (file && !loading) transfer(file.name, file)
            e.target.value = ''
          }}
        />
      </div>
      {creating && (
        <form onSubmit={mkdir}>
          <input aria-label="文件夹名称" placeholder="文件夹名称" name="name" required />
          <button>创建</button>
        </form>
      )}
      {progress && (
        <div className="filebar">
          <strong>{progress.name}</strong>
          <progress max="100" value={progress.pct} />
          <button aria-label="取消传输" onClick={() => load.current.abort()}>
            <X size={16} />
          </button>
        </div>
      )}
      <ul>
        {files.map((f) => (
          <li key={f.name}>
            <button
              disabled={loading || !!progress}
              onClick={() => (f.directory ? refresh(join(f.name)) : transfer(f.name))}
            >
              {f.directory ? <Folder size={18} /> : <File size={18} />}
              <strong>{f.name}</strong>
              {!f.directory && (
                <>
                  <small>{size(f.size)}</small>
                  <Download size={16} />
                </>
              )}
            </button>
          </li>
        ))}
      </ul>
      {loading && <p>读取中…</p>}
      {!loading && !files.length && <p>此处为空，可以拖入文件。</p>}
      <p role="status">{state}</p>
    </div>
  )
}
