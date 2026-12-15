// Used both for a targeted inspect and for locating the matching lesson step.
// Do not read editor buffers or forms. Only structural fields and a few
// normalised settings from rendered lines may leave the document.
function hostessWorkflow(url, find) {
  if (Array.isArray(url)) [url, find] = url
  if (url !== location.href) return
  // A bounded observation must not be mistaken for the entire workflow.
  // Report only fixed categories, never the contents of skipped fields.
  const limits = new Set()
  const editable = 'input,textarea,select,[contenteditable]:not([contenteditable=false])'
  const excluded = editable + ',form,[role=textbox],[hidden],[aria-hidden=true],[inert],[data-hostess]'
  // A previous editor or graph can still have layout boxes while the
  // entire panel is transparent. Use the same test for reading and locating.
  const painted = (el) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  const visible = (el) =>
    el &&
    !el.closest(excluded) &&
    !el.querySelector(editable) &&
    painted(el)
  // innerText includes transparent syntax spans. Do not join fragments
  // across a hidden span into a new task name or value.
  function readableText(el) {
    const parts = el.getElementsByTagName('*')
    if (parts.length > 4000) {
      limits.add('source')
      return ''
    }
    for (const part of parts) {
      if (part.getClientRects().length && !painted(part) && part.textContent.trim()) return ''
    }
    return el.innerText ?? el.textContent ?? ''
  }
  const safe = (s) =>
    s &&
    s.length <= 64 &&
    /^[\p{L}_][\p{L}\p{N} _.\-()]*$/u.test(s) &&
    !/password|passcode|secret|token|api.?key|credential|cookie|парол|секрет|\d{4}|[\w-]{28}/i.test(s)
  const nodes = [],
    tasks = [],
    triggers = [],
    disabled = new Set(),
    edges = [],
    matching = []
  // Resolve node identifiers only within a single diagram. Graphviz commonly
  // reuses node1, node2 … for each embedded SVG.
  const graphs = new Map(),
    markers = new Map()
  function marker(label, el) {
    if (!markers.has(el)) markers.set(el, label)
    if (
      el.matches(
        '[data-disabled="true"],.disabled,.is-disabled,.vue-flow__node--disabled,.react-flow__node--disabled',
      )
    )
      disabled.add(label)
  }
  function graph(el) {
    const root = el.closest('.react-flow,.vue-flow') || el.closest('svg') || el.getRootNode()
    if (!graphs.has(root)) graphs.set(root, new Map())
    return graphs.get(root)
  }
  function match(label, el) {
    if (find?.includes(label.toLowerCase())) matching.push(el)
  }
  const roots = [document]
  let frames = 0
  for (const root of roots) {
    for (const host of root.querySelectorAll('*')) {
      if (host.localName === 'iframe' && !host.hasAttribute('sandbox') && visible(host)) {
        const doc = host.contentDocument
        if (
          doc?.documentElement &&
          (doc.URL === 'about:srcdoc' || new URL(doc.URL).origin === location.origin)
        ) {
          if (frames >= 24 || roots.length >= 4096) {
            limits.add('roots')
            continue
          }
          roots.push(doc)
          frames++
        }
      }
      if (!host.shadowRoot || host.closest(excluded) ||
          (!host.getClientRects().length && getComputedStyle(host).display !== 'contents')) continue
      if (roots.length >= 4096) {
        limits.add('roots')
        break
      }
      roots.push(host.shadowRoot)
    }
  }
  function* elements(selector) {
    for (const root of roots) yield* root.querySelectorAll(selector)
  }
  // Only follow task lists on structural keys of recognised flow containers.
  // Never traverse arbitrary plugin options, arguments, templates or inputs.
  const linesByName = new Map()
  for (const block of elements('pre, .view-lines, .cm-content[contenteditable=false]')) {
    // Monaco hides its visual lines from assistive technologies because
    // it exposes a separate input. Only consider rendered, non-input lines.
    const rendered = block.matches('.monaco-editor .view-lines')
      ? (line) =>
          !line.closest(editable + ',form,[hidden],[inert],[data-hostess]') &&
          !line.querySelector(editable) &&
          painted(line)
      : visible
    if (!rendered(block)) continue
    if (block.childElementCount > 600) {
      limits.add('source')
      continue
    }
    const rows = block.matches('pre') ? null : Array.from(block.children).filter(rendered)
    const source = rows ? '' : readableText(block)
    const lines = rows ? rows.map(readableText) : source.slice(0, 20000).split('\n')
    if (source.length > 20000 || lines.length > 600) limits.add('source')
    // A partial last line may look like a different but valid id or type.
    if (source.length > 20000) lines.pop()
    // Parse just list structure and bounded id/type scalars. Do not parse
    // the YAML document or resolve tags, aliases or templates. The first
    // field can be any mapping key. Continuations have a fixed indentation.
    const data = lines
      .slice(0, 600)
      .map((s, index) => {
        const line = s.replace(/\u00a0/g, ' ')
        const text = line
          .trim()
          .replace(/\s+#.*$/, '')
          .trimEnd()
        return { index, indent: line.search(/\S/), text }
      })
      .filter((row) => row.text && !row.text.startsWith('#'))
    const scalar = (s) => {
      const value = s?.match(/^(["']?)([\p{L}_][\p{L}\p{N}_.-]{0,63})\1$/u)?.[2]
      return safe(value) ? value : undefined
    }
    // Recognise a small grammar, never return templates, variable names,
    // command bodies, paths, addresses, header values or arbitrary scalars.
    function describe(task, fields, next) {
      if (!task.type.startsWith('io.kestra.')) return
      const field = (key) => {
        const s = fields.get(key)?.value
        return s && s.length <= 110 ? s.replace(/^(["'])(.*)\1$/, '$2') : ''
      }
      if (/\.trigger\.Schedule$/.test(task.type)) {
        const match = field('cron').match(/^([0-5]?\d) +([01]?\d|2[0-3]) +\* +\* +(\*|1-5)$/)
        if (match) {
          task.schedule = {
            days: match[3] === '*' ? 'daily' : 'weekdays',
            time: match[2].padStart(2, '0') + ':' + match[1].padStart(2, '0'),
          }
          if (field('timezone') === 'UTC') task.schedule.timezone = 'UTC'
        }
      }
      if (/\.http\.Request$/.test(task.type) && /^(GET|HEAD|PUT|POST|PATCH|DELETE)$/.test(field('method')))
        task.method = field('method')
      if (/\.Commands$/.test(task.type)) {
        const group = fields.get('commands')
        if (group && !group.value) {
          const indent = data[group.row + 1]?.indent
          let count = 0
          for (let k = group.row + 1; k < next && data[k].indent >= indent; k++) {
            if (data[k].indent !== indent) continue
            if (!/^-\s+/.test(data[k].text)) break
            count++
          }
          if (count > 0 && count <= 30) task.commandEntries = count
        }
      }
      const test = (expr) => {
        const m = expr.match(
          /^\{\{\s*(inputs|outputs|vars)\.[a-zA-Z_]\w{0,36}(?:\.[a-zA-Z_]\w{0,36})?\s*(==|!=)\s*(true|false)\s*\}\}$/,
        )
        return m && { source: m[1], operator: m[2], expected: m[3] === 'true' }
      }
      if (/\.flow\.If$/.test(task.type) && test(field('condition'))) task.test = test(field('condition'))
      if (test(field('runIf'))) task.runTest = test(field('runIf'))
    }
    // A sequence may be flush with its key. Bound each block first, so
    // sibling fields (including plugin arguments) cannot become tasks.
    function blockEnd(start, end) {
      let i = start + 1
      const row = data[start]
      const indent = row.indent + (row.text.match(/^-\s+/)?.[0].length || 0)
      while (i < end && (data[i].indent > indent ||
        (data[i].indent === indent && /^-(?:\s|$)/.test(data[i].text)))) i++
      return i
    }
    // Case names can be sensitive input values. Only expose the ordinal
    // of each alternative within this Switch, never the matching value.
    function cases(start, end, parent, level) {
      const indent = data[start + 1]?.indent
      let caseIndex = 0
      for (let i = start + 1; i < end;) {
        const next = blockEnd(i, end)
        caseIndex++
        if (data[i].indent !== indent || !/^.+:\s*(?:\[\s*\])?$/.test(data[i].text)) {
          limits.add('unreadable')
        } else if (data[i].text.endsWith(':')) {
          list(i, next, parent, 'cases', level, { caseIndex })
        }
        i = next
      }
    }
    function list(start, end, parent, branch, level, { trigger, caseIndex, dag } = {}) {
      const items = trigger ? triggers : tasks
      const limit = trigger ? 10 : 60
      end = blockEnd(start, end)
      if (start + 1 >= end) return
      const indent = data[start + 1]?.indent
      for (let i = start + 1; i < end; ) {
        const head = data[i]
        if (head.indent !== indent || !/^-(?:\s+|$)/.test(head.text)) {
          limits.add('unreadable')
          return
        }
        if (level > 5 || items.length >= limit) {
          limits.add(level > 5 ? 'depth' : trigger ? 'triggers' : 'tasks')
          return
        }
        let next = i + 1
        while (next < end && data[next].indent > indent) next++
        const prefix = head.text.match(/^-\s*/)[0].length
        let fieldIndent = head.text === '-' ? data[i + 1]?.indent : indent + prefix
        let first = i, last = next
        if (dag) {
          // Each Dag child is wrapped in a task mapping. Its neighbours
          // such as dependsOn and their values are not task declarations.
          let wrapper
          for (let j = i; j < next; j++) {
            if (j !== i && data[j].indent !== fieldIndent) continue
            if (/^(["']?)task\1\s*:$/.test(j === i ? head.text.slice(prefix) : data[j].text)) {
              wrapper = j
              break
            }
          }
          if (wrapper === undefined || wrapper + 1 >= next || data[wrapper + 1].indent <= fieldIndent) {
            limits.add('unreadable')
            i = next
            continue
          }
          first = wrapper + 1
          last = first
          while (last < next && data[last].indent > fieldIndent) last++
          fieldIndent = data[first].indent
        }
        const fields = new Map()
        for (let j = first; j < last; j++) {
          if (j !== i && data[j].indent !== fieldIndent) continue
          const field = (j === i ? head.text.slice(prefix) : data[j].text).match(
            /^(["']?)(id|type|disabled|runIf|then|else|tasks|errors|finally|cases|defaults|cron|timezone|method|commands|condition)\1\s*:(?:\s+(.+))?$/,
          )
          if (!field) continue
          const name = field[2]
          fields.set(name, fields.has(name) ? null : { row: j, value: field[3] })
        }
        const id = scalar(fields.get('id')?.value)
        const type = scalar(fields.get('type')?.value)
        if (
          id &&
          id.length <= 48 &&
          type &&
          /^[a-zA-Z][\w.]*$/.test(type) &&
          (!trigger || /^io\.kestra\.(?:\w+\.)*trigger\.\w+$/.test(type))
        ) {
          const task = { id, type }
          describe(task, fields, last)
          if (/^true$/i.test(fields.get('disabled')?.value)) {
            task.disabled = true
            disabled.add(id)
          }
          if (parent) task.parent = parent
          if (branch) task.branch = branch
          if (caseIndex) task.caseIndex = caseIndex
          if (fields.has('runIf')) task.conditional = true
          items.push(task)
          if (rows) {
            const row = rows[data[fields.get('id').row].index]
            linesByName.set(id, linesByName.has(id) ? null : row)
          }
          if (
            /^io\.kestra\.(?:plugin\.)?core\.flow\.(?:If|Parallel|Sequential|ForEach|EachParallel|EachSequential|LoopUntil|WorkingDirectory|AllowFailure|Switch|Dag|DAG|Until)$/.test(
              type,
            )
          ) {
            for (const [key, field] of fields) {
              if (!['then', 'else', 'tasks', 'errors', 'finally', 'defaults', 'cases'].includes(key)) continue
              if ((key === 'cases' || key === 'defaults') && !type.endsWith('.Switch')) continue
              if (!field || field.value) {
                if (!/^\[\s*\]$|^\{\s*\}$/.test(field?.value)) limits.add('unreadable')
              } else if (key === 'cases') {
                cases(field.row, blockEnd(field.row, last), id, level + 1)
              } else {
                list(field.row, last, id, key, level + 1, { dag: key === 'tasks' && /\.(Dag|DAG)$/.test(type) })
              }
            }
          } else if (/^io\.kestra\.(?:plugin\.)?core\.flow\./.test(type) &&
            ['tasks', 'then', 'else', 'cases', 'errors', 'finally'].some(key => fields.has(key))) {
            limits.add('unreadable')
          }
        } else limits.add('unreadable')
        i = next
      }
    }
    const groups = new Map()
    for (const [i, row] of data.entries()) {
      if (row.indent) continue
      const key = row.text.match(/^(["']?)(tasks|triggers|errors|finally|afterExecution)\1\s*:(?:\s+(.+))?$/)
      if (!key) continue
      if (groups.has(key[2])) limits.add('unreadable')
      groups.set(key[2], { i, value: key[3] })
    }
    for (const name of ['tasks', 'errors', 'finally', 'afterExecution', 'triggers']) {
      const group = groups.get(name)
      const handler = name !== 'tasks' && name !== 'triggers'
      if (!group || (handler && !groups.has('tasks'))) continue
      if (!group.value) list(group.i, data.length, '', handler ? name : '', 0, { trigger: name === 'triggers' })
      else if (!/^\[\s*\]$/.test(group.value)) limits.add('unreadable')
    }
  }
  const declarations = [...tasks, ...triggers]
  for (const el of elements(
    '.vue-flow__node,.react-flow__node,[data-node-id],[data-task-id],svg g.node,svg [role=graphics-symbol][aria-label],[role=tree][aria-label*=flow i] [role=treeitem]',
  )) {
    if (!visible(el)) continue
    const nameEl = el.querySelector('[data-node-label],.node-label,.nodeLabel,.task-name,text')
    const title = el.querySelector(':scope > title')?.textContent?.trim()
    let label = (
      el.getAttribute('aria-label') ||
      (visible(nameEl) && readableText(nameEl)) ||
      (typeof el.innerText === 'string' && readableText(el)) ||
      title ||
      ''
    )
      .trim()
      .split('\n')[0]
      .trim()
    // A zoom change in Kestra swaps a full task card, including status
    // badges, for just an icon. Bind the renderer's exact node key to a
    // unique declaration we already observed, never expose arbitrary IDs.
    if (el.matches('.vue-flow__node,.react-flow__node')) {
      const key = el.getAttribute('data-id') || el.getAttribute('data-node-id')
      const known = declarations.filter(
        (task) =>
          key === 'root.' + task.id ||
          key === 'root.Triggers.' + task.id ||
          (key === task.id && task.type.startsWith('io.kestra.')),
      )
      if (known.length === 1) label = known[0].id
      else if (!known.length && label && label.length <= 95) {
        const words = label.split(/\s+/)
        const named = declarations.filter(
          (task) =>
            task.type.startsWith('io.kestra.') &&
            words.includes(task.id) &&
            words.some((word) => word.includes('.') && task.type.endsWith('.' + word)),
        )
        if (named.length === 1) label = named[0].id
      }
    }
    if (!safe(label)) continue
    if (nodes.length >= 40) {
      limits.add('nodes')
      break
    }
    nodes.push(label)
    match(label, el)
    marker(label, el)
    const names = graph(el)
    for (const key of new Set([
      el.getAttribute('data-node-id'),
      el.getAttribute('data-task-id'),
      el.getAttribute('data-id'),
      el.id,
      title,
      el.id.match(/^flowchart-(.+)-\d+$/)?.[1],
    ])) {
      if (key && key.length <= 100) names.set(key, names.has(key) ? null : label)
    }
  }
  // At low zoom Kestra renders a plugin icon instead of the task name.
  // Match by an unambiguous type only, never by screen position or index.
  const plugins = []
  for (const el of elements(
    'img[alt^="io.kestra."],[aria-label^="io.kestra."],[title^="io.kestra."],svg > title',
  )) {
    let icon = el.matches('title') ? el.parentElement : el
    const type = el.matches('title')
      ? el.textContent
      : el.getAttribute('alt') || el.getAttribute('aria-label') || el.getAttribute('title')
    if (!visible(icon) || !safe(type) || !/^io\.kestra\.(?:[\w]+\.)+[\w]+$/.test(type)) continue
    // An unloaded plugin image may have a 0 × 0 client rect even though
    // the graph still shows the node. Anchor to the smallest visible wrapper.
    for (let i = 0; i < 4; i++) {
      const box = icon.getBoundingClientRect()
      if (box.width >= 3 && box.height >= 3) break
      const parent = icon.parentElement
      if (!parent || !visible(parent)) break
      const r = parent.getBoundingClientRect()
      if (r.width > 240 || r.height > 140) break
      icon = parent
    }
    if (plugins.some((p) => p.icon === icon)) continue
    if (plugins.length >= 40) {
      limits.add('icons')
      break
    }
    plugins.push({ icon, type })
  }
  const icons = []
  for (const { icon, type } of plugins) {
    if (plugins.filter((p) => p.type === type).length !== 1) continue
    const anchor = icon.closest('.vue-flow__node,.react-flow__node,[data-node-id],[data-task-id]') || icon
    const named = [...tasks, ...triggers].filter((task) => task.type === type)
    const label = markers.get(anchor) || (named.length === 1 ? named[0].id : type.split('.').at(-1))
    if (!safe(label)) continue
    const names = graph(anchor)
    for (const key of [anchor.dataset.id, anchor.dataset.nodeId, anchor.dataset.taskId, label]) {
      if (key && !names.has(key)) names.set(key, label)
    }
    icons.push({ label, type })
    if (nodes.includes(label)) continue
    marker(label, anchor)
    nodes.push(label)
    match(label, icon)
  }
  // When the graph is collapsed, point to a single rendered declaration,
  // never the whole editor or a line containing task arguments.
  for (const [id, line] of linesByName) {
    if (!line || nodes.includes(id)) continue
    if (nodes.length >= 40) {
      limits.add('nodes')
      break
    }
    nodes.push(id)
    match(id, line)
  }
  // A node can be matched both on its wrapper and on a nested task badge.
  // Do not collapse two independent nodes that merely share the same name.
  if (find) return matching.filter((el) => !matching.some((other) => el !== other && el.contains(other)))
  function connect(from, to, branch) {
    if (!from || !to || from === to || edges.some(e => e.from === from && e.to === to)) return
    if (edges.length >= 50) limits.add('edges')
    else edges.push(branch ? { from, to, branch } : { from, to })
  }
  for (const el of elements(
    '[data-source][data-target],[data-source-node][data-target-node],[data-source-id][data-target-id],svg g.edge,.vue-flow__edge,.react-flow__edge,svg path.flowchart-link',
  )) {
    const names = graph(el)
    const pair =
      el
        .querySelector(':scope > title')
        ?.textContent?.trim()
        .match(/^([^>]+)->([^>]+)$/) ||
      el.getAttribute('aria-label')?.match(/^Edge from (\S+) to (\S+)$/i) ||
      el.id.match(/^L[-_]([a-zA-Z0-9]+)[-_]([a-zA-Z0-9]+)[-_]\d+$/)
    const key = (side, i) =>
      el.getAttribute('data-' + side) ||
      el.getAttribute('data-' + side + '-node') ||
      el.getAttribute('data-' + side + '-id') ||
      pair?.[i]
    let from = names.get(key('source', 1)),
      to = names.get(key('target', 2))
    if ((!from || !to) && el.matches('.vue-flow__edge,.react-flow__edge')) {
      const id = el.getAttribute('data-id') || el.getAttribute('data-testid') || el.id
      const ends = []
      const encoded = id?.replace(/^(?:rf__edge-|vueflow__edge-|reactflow__edge-)/, '')
      for (const [key, value] of names) {
        if (!value || !encoded?.startsWith(key + '-')) continue
        const target = names.get(encoded.slice(key.length + 1))
        if (target) ends.push([value, target])
      }
      if (ends.length === 1) [from, to] = ends[0]
    }
    if (from && to && visible(el)) connect(from, to)
    if (limits.has('edges')) break
  }
  // Use endpoints of a drawn, directed connector only if they land on
  // distinct, unambiguous nodes in this diagram. Never sort nodes by layout.
  let budget = 150
  for (const path of elements('svg path[marker-end],svg line[marker-end]')) {
    if (limits.has('edges') || budget-- <= 0) {
      limits.add('edges')
      break
    }
    if (
      !visible(path) ||
      path.hasAttribute('marker-start') ||
      !path.getAttribute('marker-end').startsWith('url(')
    )
      continue
    const transform = path.getScreenCTM()
    if (!transform || !path.getTotalLength()) continue
    function endpoint(length) {
      const point = path.getPointAtLength(length).matrixTransform(transform)
      const candidates = new Set()
      for (const [node, label] of markers) {
        if (graph(path) !== graph(node)) continue
        const r = node.getBoundingClientRect()
        if (
          point.x >= r.left - 10 &&
          point.x <= r.right + 10 &&
          point.y >= r.top - 10 &&
          point.y <= r.bottom + 10
        )
          candidates.add(label)
      }
      if (candidates.size === 1) return [...candidates][0]
    }
    const from = endpoint(0),
      to = endpoint(path.getTotalLength())
    connect(from, to)
  }
  // A visible If declaration explicitly points into the first task of each
  // branch. Keep that distinction from dependencies drawn on a canvas.
  for (const parent of tasks) {
    if (
      !/\.flow\.If$/.test(parent.type) ||
      !nodes.includes(parent.id) ||
      tasks.filter((t) => t.id === parent.id).length !== 1 ||
      edges.some((e) => e.from === parent.id)
    )
      continue
    for (const branch of ['then', 'else']) {
      const child = tasks.find((t) => t.parent === parent.id && t.branch === branch)
      if (
        !child ||
        !nodes.includes(child.id) ||
        tasks.filter((t) => t.id === child.id).length !== 1
      )
        continue
      connect(parent.id, child.id, branch)
    }
  }
  const result = { nodes, edges, tasks, icons, triggers, disabled: [...disabled] }
  if (limits.size) Object.assign(result, { truncated: true, limits: [...limits] })
  return result
}

// Only inspect a canvas explicitly identified as a workflow. Live pixels
// stay in the page. A digest is compared locally with a fresh rendering.
function hostessBoard(url, locate = false) {
  if (Array.isArray(url)) [url, locate] = url
  if (url !== location.href) return
  const boards = Array.from(document.querySelectorAll('canvas')).filter((el) => {
    const name = [el.getAttribute('aria-label'), el.id, el.className, el.getAttribute('title')].join(' ')
    return (
      /workflow|flowchart|diagram|topology|pipeline|node-graph|схем|процесс|диаграм/i.test(name) &&
      !el.closest('form,[hidden],[aria-hidden=true],[inert],[contenteditable],[data-hostess]') &&
      el.width >= 180 &&
      el.height >= 80 &&
      el.width * el.height <= 2500000 &&
      el.getBoundingClientRect().width > 140 &&
      el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    )
  })
  if (boards.length !== 1) return
  const canvas = boards[0]
  if (locate === true) return canvas
  // Do not request a rendering context on the live canvas. Acquiring one
  // could interfere with a site that has not initialised its renderer yet.
  if (!crypto.subtle) return
  try {
    const { width, height } = canvas
    const copy = document.createElement('canvas')
    copy.width = width
    copy.height = height
    const ctx = copy.getContext('2d', { willReadFrequently: true })
    ctx.drawImage(canvas, 0, 0)
    const pixels = ctx.getImageData(0, 0, width, height).data
    // Only the anonymous renderer supplies a reference. Compress flat
    // regions and cap the payload. Never send live pixels to the worker.
    if (locate === 'reference') {
      const values = new Uint32Array(pixels.buffer)
      let runs = ''
      for (let i = 0; i < values.length; ) {
        let n = 1
        while (n < 256 && values[i + n] === values[i]) n++
        const p = i * 4
        runs += String.fromCharCode(n - 1, pixels[p], pixels[p + 1], pixels[p + 2], pixels[p + 3])
        if (runs.length > 360000) return
        i += n
      }
      return { width, height, runs: btoa(runs) }
    }
    if (locate) {
      if (
        locate.width !== width ||
        locate.height !== height ||
        typeof locate.runs !== 'string' ||
        locate.runs.length > 480000
      )
        return
      const runs = atob(locate.runs)
      if (runs.length % 5) return
      // Skia GPU and CPU antialiasing differ slightly at glyph edges.
      // Compare every channel of every pixel, including transparency.
      let p = 0
      let corners = Math.min(256, Math.floor((width * height) / 1000))
      for (let i = 0; i < runs.length; i += 5) {
        const end = p + (runs.charCodeAt(i) + 1) * 4
        if (end > pixels.length) return
        while (p < end) {
          const a = pixels[p + 3],
            b = runs.charCodeAt(i + 4)
          // At a one-pixel stroke corner Skia can cover either 1/4 or
          // 1/2 of a pixel. Never excuse missing ink or a solid pixel.
          const corner = Math.abs(a - b) > 5
          if (
            corner &&
            (a === 0 || b === 0 || a === 255 || b === 255 || Math.abs(a - b) > 65 || --corners < 0)
          )
            return
          for (let j = 0; j < 3; j++) {
            const live = pixels[p + j],
              expected = runs.charCodeAt(i + j + 1)
            if (Math.abs(live - expected) <= 5) continue
            // Compare premultiplied values at nearly transparent edges.
            if (corner || Math.abs(live * a - expected * b) > 5 * 255) return
          }
          p += 4
        }
      }
      if (p !== pixels.length) return
    }
    // Subsequent checks in the original tab require an exact match.
    const bytes = new Uint8Array(pixels.byteLength + 8)
    new Uint32Array(bytes.buffer, 0, 2).set([width, height])
    bytes.set(pixels, 8)
    return crypto.subtle
      .digest('SHA-256', bytes)
      .then((buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join(''))
  } catch {
    return
  }
}

// Installed only in the anonymous, disposable browser before site scripts.
// For each candidate title, compare the pixels before and after it is
// drawn. At inspection time require the same ink to still be visible.
function hostessRecordNodes() {
  const records = new WeakMap()
  const prototype = CanvasRenderingContext2D.prototype
  const read = (ctx, area) => ctx.getImageData(...area).data
  function prepare(ctx, [raw, x, y]) {
    const data = records.get(ctx.canvas)
    if (!data || typeof raw !== 'string' || ctx.globalAlpha < 0.3) return
    const label = raw.trim()
    if (
      !/^[\p{L}][\p{L}\p{N} _().-]{1,45}$/u.test(label) ||
      /secret|password|token|key|парол|секрет|credential|cookie|otp|passcode|[a-z0-9_-]{23,}/i.test(label) ||
      (label.match(/\p{N}/gu)?.length || 0) > 3
    )
      return
    const { a, b, c, d, e, f } = ctx.getTransform()
    if (b || c || a <= 0 || d <= 0) return
    const px = x * a + e,
      py = y * d + f
    const box = data.boxes.findLast(
      ([l, t, w, h]) => px >= l - 1 && px <= l + w + 1 && py >= t && py <= t + h,
    )
    if (!box) return
    const area = box.map((n, i) => (i < 2 ? Math.floor(n) : Math.ceil(n)))
    data.budget -= area[2] * area[3]
    if (data.points.length >= 40 || data.budget < 0) {
      data.truncated = true
      return
    }
    return { data, box, area, label, before: read(ctx, area) }
  }
  function record(ctx, { data, box, area, label, before }) {
    const after = read(ctx, area)
    const ink = []
    for (let i = 0; i < after.length; i += 4) {
      if (
        Math.abs(after[i] - before[i]) >= 32 ||
        Math.abs(after[i + 1] - before[i + 1]) >= 32 ||
        Math.abs(after[i + 2] - before[i + 2]) >= 32 ||
        Math.abs(after[i + 3] - before[i + 3]) >= 32
      ) {
        ink.push(i)
        if (ink.length > 24000) return
      }
    }
    if (ink.length < 8) return
    data.points.push({ label, box, area, ink, after })
  }
  function visible(ctx, { area, ink, after }) {
    const current = read(ctx, area)
    return ink.every(
      (i) =>
        current[i] === after[i] &&
        current[i + 1] === after[i + 1] &&
        current[i + 2] === after[i + 2] &&
        current[i + 3] === after[i + 3],
    )
  }
  for (const name of ['clearRect', 'fillRect', 'strokeRect', 'roundRect', 'rect', 'fillText', 'strokeText']) {
    const original = prototype[name]
    if (!original) continue
    prototype[name] = function (...args) {
      const text = name === 'fillText' || name === 'strokeText'
      let title
      if (text)
        try {
          title = prepare(this, args)
        } catch {}
      const result = Reflect.apply(original, this, args)
      try {
        if (text) {
          if (title) record(this, title)
          return result
        }
        const canvas = this.canvas
        if (canvas.width < 180 || canvas.height < 80 || canvas.width * canvas.height > 2500000) return result
        if (!records.has(canvas)) records.set(canvas, { boxes: [], points: [], budget: 2500000, ctx: this })
        const data = records.get(canvas)
        const { a, b, c, d, e, f } = this.getTransform()
        if (b || c || a <= 0 || d <= 0) return result
        const [x, y, w, h] = args,
          box = [x * a + e, y * d + f, w * a, h * d]
        if (name === 'clearRect') {
          if (box[0] <= 0 && box[1] <= 0 && box[2] >= canvas.width && box[3] >= canvas.height)
            records.delete(canvas)
        } else if (data.boxes.length < 100 && this.globalAlpha >= 0.3) {
          if (
            box[0] >= 0 &&
            box[1] >= 0 &&
            box[2] >= 32 &&
            box[3] >= 16 &&
            box[2] <= canvas.width * 0.7 &&
            box[3] <= canvas.height * 0.75 &&
            box[0] + box[2] <= canvas.width &&
            box[1] + box[3] <= canvas.height
          )
            data.boxes.push(box)
        }
      } catch {}
      return result
    }
  }
  Object.defineProperty(window, '__hostessDrawnNodes', {
    value: (canvas) => {
      const data = records.get(canvas)
      if (!data) return { nodes: [] }
      const all = data.points.filter((p) => visible(data.ctx, p))
      const nodes = all
        .filter(
          (item, i) =>
            all.findIndex((p) => p.box === item.box) === i &&
            all.filter((p) => p.label.toLowerCase() === item.label.toLowerCase()).length === 1,
        )
        .map(({ label, box }) => ({
          label,
          box: box.map((v, i) => v / (i % 2 ? canvas.height : canvas.width)),
        }))
      return { nodes, truncated: data.truncated || nodes.length < all.length }
    },
  })
}
