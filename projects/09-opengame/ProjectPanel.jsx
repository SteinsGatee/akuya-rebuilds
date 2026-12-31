import { FlightEditor } from './FlightEditor.jsx'
import React, { useEffect, useRef, useState } from 'react'
import { library } from './catalog.js'
import { boards, story } from './workshop.js'
import { modes, themes, arcade, validate } from './design.js'
import { simulate } from './simulation.js'
import { packageProject } from './publish.js'

const pages = ['我的作品', '关卡与剧情', '绘制素材', '事件规则', '发布包', '关卡库']
const seedSprite = [
  '000003300000',
  '000003300000',
  '000033330000',
  '333333333333',
  '033333333330',
  '003333333300',
  '000333333000',
  '000333333000',
  '003330033300',
  '003300003300',
  '003000000300',
  '000000000000',
]
const shelfKey = 'lode-arcade.shelf'
const tools = {
  maze: { '#': '墙', '.': '路', '*': '星' },
  warehouse: { '#': '墙', '.': '路', B: '箱', P: '人', T: '目标' },
  picture: { 0: '暗', 1: '亮' },
}
function Grid({ rows, mark, change, colors }) {
  const size = rows.length
  function paint(index) {
    const y = Math.floor(index / size),
      x = index % size
    const next = [...rows]
    next[y] = next[y].slice(0, x) + mark + next[y].slice(x + 1)
    change(next)
  }
  return (
    <div className="map" style={{ gridTemplateColumns: 'repeat(' + size + ',1fr)' }}>
      {[...rows.join('')].map((char, i) => (
        <button
          key={i}
          aria-label={'格 ' + (i + 1) + ' ' + char}
          onClick={() => paint(i)}
          onPointerEnter={(e) => {
            if (e.buttons === 1) paint(i)
          }}
          style={{
            background:
              colors?.[char] ||
              { '#': '#505e80', '.': '#181e2e', '*': '#ffe385', 0: '#121728', 1: '#88ebcb' }[char] ||
              '#89bfff',
          }}
        >
          {!colors && !['#', '.', '0', '1'].includes(char) ? char : ''}
        </button>
      ))}
    </div>
  )
}

function StageEditor({ spec, set }) {
  const [rows, change] = useState(spec.board || boards[spec.mode])
  const [mark, pick] = useState(spec.mode === 'picture' ? '1' : '.')
  const [dialogue, dialog] = useState(spec.dialogue || story)
  if (spec.mode === 'story')
    return (
      <>
        <p>每段对白有两条分支。导入 JSON 可增加至 20 幕。</p>
        {dialogue.map((node, i) => {
          function update(fields) {
            dialog(dialogue.map((old, j) => (j === i ? { ...old, ...fields } : old)))
          }
          function patch(index, col, value) {
            update({
              choices: node.choices.map((row, j) =>
                index !== j ? row : row.map((v, k) => (k !== col ? v : value)),
              ),
            })
          }
          return (
            <div className="node" key={i}>
              <label>
                第 {i + 1} 幕
                <input maxLength={32} value={node.line} onChange={(e) => update({ line: e.target.value })} />
              </label>
              {node.choices.map(([label, next], j) => (
                <div key={j}>
                  <input
                    aria-label={'分支 ' + (i + 1) + '-' + (j + 1)}
                    value={label}
                    maxLength={12}
                    onChange={(e) => patch(j, 0, e.target.value)}
                  />
                  <select
                    aria-label={'去向 ' + (i + 1) + '-' + (j + 1)}
                    value={next}
                    onChange={(e) =>
                      patch(j, 1, /^\d+$/.test(e.target.value) ? Number(e.target.value) : e.target.value)
                    }
                  >
                    {dialogue.slice(i + 1).map((_, k) => (
                      <option key={k} value={i + k + 1}>
                        第 {i + k + 2} 幕
                      </option>
                    ))}
                    <option value="won">成功</option>
                    <option value="lost">失败</option>
                  </select>
                </div>
              ))}
            </div>
          )
        })}
        <button className="primary" onClick={() => set({ dialogue })}>
          应用剧情
        </button>
      </>
    )
  if (!rows)
    return (
      <p>
        换到「迷宫寻路」「推箱入库」「像素填图」可逐格画关卡，换到「分支故事」可改对白和选择。当前玩法可在「事件规则」里增加触发条件。
      </p>
    )
  return (
    <>
      <p>
        {spec.mode === 'picture'
          ? '画出要猜的图案，数字提示会自动生成。'
          : spec.mode === 'maze'
            ? '保留外墙、S 和 E。放三颗星，应用时检查从起点能否走到。'
            : '放好一名角色、木箱和目标。应用前会搜索可行推法。'}
      </p>
      <div className="choices">
        {Object.entries(tools[spec.mode]).map(([v, label]) => (
          <button key={v} aria-pressed={mark === v} onClick={() => pick(v)}>
            {label}
          </button>
        ))}
      </div>
      <Grid rows={rows} mark={mark} change={change} />
      <div className="choices">
        <button className="primary" onClick={() => set({ board: rows })}>
          应用关卡
        </button>
        <button
          onClick={() => {
            change(boards[spec.mode])
            set({ board: undefined })
          }}
        >
          使用原关卡
        </button>
      </div>
    </>
  )
}

function SpriteEditor({ spec, set, feedback }) {
  const [data, change] = useState(spec.sprite || seedSprite)
  const [mark, pick] = useState('2')
  const [accent, color] = useState(spec.accent || themes[spec.theme].accent)
  const colors = ['#202437', '#fff9e8', accent, '#ffdc72', '#ff897d', themes[spec.theme].ink]
  const labels = ['橡皮', '白', '主色', '金', '红', '深色']
  async function upload(event) {
    const file = event.target.files[0]
    if (!file) return
    if (file.type !== 'image/png' || file.size > 260 * 1024) {
      feedback('请选不超过 260 KB 的 PNG')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      const picture = new Image()
      picture.onerror = () => feedback('无法读取 PNG')
      picture.onload = () => set({ image: reader.result, sprite: undefined, accent })
      picture.src = reader.result
    }
    reader.readAsDataURL(file)
  }
  return (
    <>
      <p>画一个 12 × 12 像素徽章，替换游戏里的星形和通关奖励。也可导入自己的透明 PNG。</p>
      <label>
        项目主色
        <input type="color" value={accent} onChange={(e) => color(e.target.value)} />
      </label>
      <div className="choices">
        {colors.map((c, i) => (
          <button
            key={i}
            style={{ borderBottom: '5px solid ' + c }}
            aria-pressed={+mark === i}
            onClick={() => pick(String(i))}
          >
            {labels[i]}
          </button>
        ))}
      </div>
      <Grid rows={data} mark={mark} change={change} colors={colors} />
      <div className="choices">
        <button className="primary" onClick={() => set({ sprite: data, image: undefined, accent })}>
          应用徽章
        </button>
        <button onClick={() => change(Array(12).fill('000000000000'))}>清空画布</button>
        <button
          onClick={() => {
            change(seedSprite)
            color(themes[spec.theme].accent)
            set({ sprite: undefined, image: undefined, accent: undefined })
          }}
        >
          还原
        </button>
      </div>
      <label>
        导入 PNG
        <input type="file" accept="image/png" onChange={upload} />
      </label>
      {spec.image && <img alt="已导入的徽章" width="90" src={spec.image} />}
    </>
  )
}
const events = { score: '分数达到', time: '剩余秒数不超过', miss: '失误达到' }
const rewards = { time: '增加秒数', life: '补充机会', message: '显示文字' }
function RuleEditor({ spec, set }) {
  const [rules, change] = useState(spec.rules || [])
  return (
    <>
      <p>规则在每次游戏中触发一次。可用它给新手多一点时间，或在关键分数显示提示。</p>
      {rules.map((r, i) => {
        const patch = (fields) => change(rules.map((v, j) => (i === j ? { ...v, ...fields } : v)))
        return (
          <div className="node" key={i}>
            <div>
              <select
                aria-label={'条件 ' + (i + 1)}
                value={r.on}
                onChange={(e) => patch({ on: e.target.value })}
              >
                {Object.entries(events).map(([k, label]) => (
                  <option key={k} value={k} disabled={!arcade(spec.mode) && k === 'miss'}>
                    {label}
                  </option>
                ))}
              </select>
              <input
                type="number"
                aria-label={'阈值 ' + (i + 1)}
                value={r.at}
                onChange={(e) => patch({ at: Number(e.target.value) })}
              />
            </div>
            <div>
              <select
                aria-label={'奖励 ' + (i + 1)}
                value={r.give}
                onChange={(e) =>
                  patch({ give: e.target.value, value: e.target.value === 'message' ? '继续加油' : 1 })
                }
              >
                {Object.entries(rewards).map(([k, label]) => (
                  <option key={k} value={k} disabled={!arcade(spec.mode) && k === 'life'}>
                    {label}
                  </option>
                ))}
              </select>
              <input
                type={r.give === 'message' ? 'text' : 'number'}
                aria-label={'数值 ' + (i + 1)}
                value={r.value}
                onChange={(e) => patch({ value: r.give === 'message' ? e.target.value : +e.target.value })}
              />
              <button onClick={() => change(rules.filter((_, j) => j !== i))}>删除</button>
            </div>
          </div>
        )
      })}
      <div className="choices">
        <button
          disabled={rules.length === 12}
          onClick={() => change([...rules, { on: 'score', at: 1, give: 'time', value: 5 }])}
        >
          添加规则
        </button>
        <button className="primary" onClick={() => set({ rules })}>
          应用规则
        </button>
      </div>
    </>
  )
}

function Shelf({ spec, load, feedback }) {
  const [saves, change] = useState(() => JSON.parse(localStorage.getItem(shelfKey) || '[]'))
  function store(next) {
    try {
      localStorage.setItem(shelfKey, JSON.stringify(next))
      change(next)
      feedback('本机作品库已更新。')
    } catch {
      feedback('浏览器存储不足，请先保存 JSON。')
    }
  }
  return (
    <>
      <p>每次保存都会留下一个独立版本。换设备前先下载作品 JSON。</p>
      <button className="primary" onClick={() => store([{ spec, at: Date.now() }, ...saves])}>
        保存当前版本
      </button>
      {saves.map(({ spec: data, at }, i) => (
        <div key={at} className="saved">
          <div>
            <b>{data.title}</b>
            <small>
              {modes[data.mode].name} · {new Date(at).toLocaleString()}
            </small>
          </div>
          <button onClick={() => load(data)}>打开</button>
          <button onClick={() => store(saves.filter((_, j) => j !== i))}>移除</button>
        </div>
      ))}
    </>
  )
}

function Publish({ spec, set, feedback, save, engine }) {
  const [report, reportSet] = useState(null)
  const [label, text] = useState(spec.cta?.label || '了解更多')
  const [url, link] = useState(spec.cta?.url || '')
  const [orientation, turn] = useState(spec.orientation || 'portrait')
  function next() {
    return validate({ ...spec, orientation, cta: url.trim() ? { url: url.trim(), label } : undefined })
  }
  function build() {
    try {
      const payload = next()
      const bytes = packageProject(payload, engine)
      save(spec.title + '.zip', 'application/zip', bytes)
      set(payload)
      feedback('已下载 ' + Math.ceil(bytes.byteLength / 1024) + ' KB，解压打开 index.html 即可试玩。')
    } catch (e) {
      feedback(e.message)
    }
  }
  return (
    <>
      <p>发布包包含游戏首页、可编辑 JSON、嵌入页、操作说明和资源检查结果。不会上传到外部站点。</p>
      <button onClick={() => reportSet(simulate(spec))}>运行对照测试</button>
      {report && (
        <div className="node">
          {Object.entries(report).map(([id, r]) => (
            <p key={id}>
              {{ reference: '完整回放', weak: '漏按一半', idle: '静置' }[id]}　{r.score}/{r.goal} 分 ·{' '}
              {r.elapsed} 秒 · {r.state === 'won' ? '通关' : '未通关'}
            </p>
          ))}
        </div>
      )}
      <label>
        布局
        <select value={orientation} onChange={(e) => turn(e.target.value)}>
          <option value="portrait">竖屏</option>
          <option value="landscape">横屏侧栏</option>
        </select>
      </label>
      <label>
        通关按钮
        <input maxLength={14} value={label} onChange={(e) => text(e.target.value)} />
      </label>
      <label>
        可选地址
        <input type="url" placeholder="https://…" value={url} onChange={(e) => link(e.target.value)} />
      </label>
      <p>填入 HTTPS 地址后，玩家可在导出游戏的结局页主动打开链接。留空则不显示按钮。</p>
      <div className="choices">
        <button
          onClick={() => {
            try {
              set(next())
            } catch (e) {
              feedback(e.message)
            }
          }}
        >
          应用布局
        </button>
        <button className="primary" onClick={build}>
          下载发布包 ZIP
        </button>
      </div>
    </>
  )
}
function Collection({ load, spec }) {
  const [term, query] = useState('')
  const [pool] = useState(library)
  const results = pool.filter(({ id, title, description, spec }) =>
    (id + title + description + modes[spec.mode].name).toLowerCase().includes(term.trim().toLowerCase()),
  )
  return (
    <>
      <label>
        查找开局
        <input
          type="search"
          aria-label="查找开局"
          placeholder="输入玩法、作品名或编号"
          value={term}
          onChange={(e) => query(e.target.value)}
        />
      </label>
      <p>{results.length} 个开局 · 选择一个即可在工作台里继续改编和导出。</p>
      <div className="catalog">
        {results.map((item) => (
          <button key={item.id} aria-pressed={spec.title === item.title} onClick={() => load(item.spec)}>
            <small>
              {modes[item.spec.mode].name} · {item.id}
            </small>
            <b>{item.title}</b>
            <span>{item.description}</span>
          </button>
        ))}
      </div>
    </>
  )
}
export function ProjectPanel({ spec, apply, save, engine, close, initial }) {
  const [page, go] = useState(initial)
  const [status, feedback] = useState('')
  const modal = useRef(null)
  useEffect(() => {
    const node = modal.current
    node.showModal()
    return () => node.close()
  }, [])
  function set(fields) {
    try {
      apply(validate({ ...spec, ...fields }))
      feedback('已更新，返回试玩即可检查。')
    } catch (e) {
      feedback(e.message)
    }
  }
  return (
    <dialog className="workshop" ref={modal} onCancel={close} data-lenis-prevent>
      <div className="work-title">
        <h2>{spec.title}</h2>
        <button onClick={close}>返回试玩</button>
      </div>
      <nav className="choices">
        {pages.map((title, i) => (
          <button
            key={title}
            aria-pressed={page === i}
            onClick={() => {
              go(i)
              feedback('')
            }}
          >
            {title}
          </button>
        ))}
      </nav>
      <p role="status">{status}</p>
      {page === 5 && (
        <Collection
          spec={spec}
          load={(next) => {
            apply(next)
            close()
          }}
        />
      )}
      {page === 0 && (
        <Shelf
          spec={spec}
          load={(data) => {
            apply(data)
            close()
          }}
          feedback={feedback}
        />
      )}
      {page === 1 &&
        (spec.mode === 'channel' ? (
          <FlightEditor spec={spec} save={set} />
        ) : (
          <StageEditor spec={spec} set={set} />
        ))}
      {page === 2 && <SpriteEditor spec={spec} set={set} feedback={feedback} />}
      {page === 3 && <RuleEditor spec={spec} set={set} />}
      {page === 4 && <Publish spec={spec} set={set} feedback={feedback} save={save} engine={engine} />}
    </dialog>
  )
}
