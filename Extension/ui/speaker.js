// Only the raw incoming stream enters this node. Its output stays silent.
// Load the same bundled script in a worklet, including under extension CSP.
;(() => {
  if (typeof AudioWorkletProcessor !== 'undefined') {
    registerProcessor('hostess-recorder', class extends AudioWorkletProcessor {
      process(inputs) {
        const frame = inputs[0]?.[0]
        if (frame) this.port.postMessage(frame)
        return true
      }
    })
    return
  }
  const moduleURL = globalThis.document?.currentScript?.src
  const url = 'http://127.0.0.1:41687/voice/'
  // The extension panel and its offscreen player share an origin. Never put
  // recordings into the lesson or its DOM. Cache keys contain no page or
  // text metadata.
  const lifetime = 24 * 60 * 60 * 1000
  const limit = 128 * 1024 * 1024
  // Match MAX_SESSIONS in src/voice.rs. Each peer uses a local CLI process.
  const maxRecordings = 16
  let database
  function open() {
    return database ||= new Promise((resolve, reject) => {
      const request = indexedDB.open('hostess-narration', 1)
      request.onupgradeneeded = () => {
        const clips = request.result.createObjectStore('clips')
        clips.createIndex('age', ['time', 'bytes'])
      }
      request.onerror = () => reject(request.error)
      request.onsuccess = () => resolve(request.result)
    }).catch(error => { database = null; throw error })
  }
  async function key(text) {
    const data = new TextEncoder().encode('codex-v3/1/' + text)
    const hash = await crypto.subtle.digest('SHA-256', data)
    return Array.from(new Uint8Array(hash)).join('-')
  }
  async function save(id, samples, rate) {
    const db = await open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction('clips', 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
      const clips = tx.objectStore('clips')
      const time = Date.now()
      clips.put({ time, bytes: samples.byteLength, samples, rate }, id)
      // Walk metadata only, newest first. Include this write in the budget.
      const scan = clips.index('age').openKeyCursor(null, 'prev')
      let size = 0
      scan.onsuccess = () => {
        const cursor = scan.result
        if (!cursor) return
        const [created, bytes] = cursor.key
        size += bytes
        if (time - created >= lifetime || size > limit) clips.delete(cursor.primaryKey)
        cursor.continue()
      }
    })
  }
  async function load(id) {
    const db = await open()
    return new Promise((resolve, reject) => {
      const request = db.transaction('clips').objectStore('clips').get(id)
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const clip = request.result
        resolve(clip && Date.now() - clip.time < lifetime ? clip : null)
      }
    })
  }

  // Playback is strictly local. A redraw, step change, replay or cache miss
  // can never create a voice session. Schedule chunks on the same audio clock.
  function play(parts, report) {
    const context = new AudioContext()
    let stopped = false
    function stop() {
      if (stopped) return
      stopped = true
      clearTimeout(timer)
      context.close().catch(() => {})
    }
    function finish(state) {
      if (stopped) return
      stop()
      report(state)
    }
    const timer = setTimeout(() => finish('error'), 6000)
    async function start() {
      const [clips] = await Promise.all([
        Promise.all(parts.map(async text => load(await key(text)))),
        context.resume(),
      ])
      if (stopped) return
      if (!clips.length || clips.some(clip => !clip)) return finish('missing')
      clearTimeout(timer)
      let at = context.currentTime
      for (const [index, { rate, samples }] of clips.entries()) {
        const buffer = context.createBuffer(1, samples.length, rate)
        const data = buffer.getChannelData(0)
        for (let i = 0; i < samples.length; i++) data[i] = samples[i] / 32768
        const source = context.createBufferSource()
        source.buffer = buffer
        source.connect(context.destination)
        if (index === clips.length - 1) source.onended = () => finish('done')
        source.start(at)
        at += buffer.duration
      }
      report('playing')
    }
    start().catch(() => finish('error'))
    return stop
  }

  // Start a peer for every missing clip up to the bridge limit. Peers take
  // work when connected, so one slow handshake cannot hold up a whole lesson.
  async function prepare(parts, signal, progress = () => {}) {
    const unique = [...new Set(parts)]
    const queue = []
    let ready = 0
    const update = () => progress(ready, unique.length)
    update()
    for (let i = 0; i < unique.length; i += maxRecordings) {
      if (signal.aborted) return 'cancelled'
      const batch = unique.slice(i, i + maxRecordings)
      const tasks = await Promise.all(batch.map(async text => {
        const id = await key(text)
        return await load(id) ? null : { id, text, tries: 0 }
      }))
      queue.push(...tasks.filter(Boolean))
    }
    if (signal.aborted) return 'cancelled'
    ready = unique.length - queue.length
    update()
    const group = new AbortController()
    const recording = AbortSignal.any([signal, group.signal])
    let failure
    async function worker() {
      let disconnected = 0
      while (queue.length && !recording.aborted) {
        let task, remaining = 40
        const state = await record(() => {
          task = remaining-- && !recording.aborted ? queue.shift() : null
          return task?.text
        }, async (samples, rate) => {
          await save(task.id, samples, rate)
          task = null
          if (recording.aborted) return
          disconnected = 0
          ready++
          update()
          // Close any peers still negotiating once all clips are on disk.
          if (ready === unique.length) group.abort()
        }, recording)
        if (state === 'cancelled' || recording.aborted) return
        if (state === 'done') continue
        if (state === 'login' || state === 'storage') {
          failure = state === 'login' ? 'login' : 'error'
          group.abort()
          return
        }
        // A failed handshake never owns a queue entry.
        if (!task && ++disconnected >= 2) return
        if (task && ++task.tries < 2) queue.unshift(task)
        if (!queue.length) return
        // Allow the local bridge to tear down the previous session.
        await new Promise(resolve => setTimeout(resolve, 400))
      }
    }
    await Promise.all(Array.from({length: Math.min(maxRecordings, queue.length)}, worker))
    return signal.aborted ? 'cancelled' : ready === unique.length ? 'done' : failure || 'error'
  }

  // Drop connection latency and the wait for the final transcript, leaving
  // a short margin at either end so soft consonants survive the cut.
  function encode(frames, rate) {
    const data = new Int16Array(frames.reduce((n, frame) => n + frame.length, 0))
    let offset = 0, first = -1, last = 0
    for (const frame of frames) {
      for (const value of frame) {
        if (Math.abs(value) > .003) {
          if (first < 0) first = offset
          last = offset
        }
        data[offset++] = Math.round(Math.max(-1, Math.min(1, value)) * 32767)
      }
    }
    if (first < 0 || last - first < rate * .08) return null
    return data.slice(Math.max(0, first - rate * .08), last + rate * .15)
  }
  function record(next, commit, signal) {
    return new Promise(resolve => {
      const cancel = () => stop('cancelled')
      signal.addEventListener('abort', cancel, { once: true })
      const stop = connectOnce(next, commit, state => {
        signal.removeEventListener('abort', cancel)
        resolve(state)
      })
    })
  }
  function connectOnce(next, commit, report) {
    const id = crypto.randomUUID()
    const abort = new AbortController()
    let peer, channel, audio, context, silence, output, source, recorder, timer, tail, opening, frames
    let requested = false, current, turn, audible, lastSound, finished, closed = false
    async function rpc(path, data) {
      let result
      if (globalThis.location?.protocol === 'chrome-extension:') {
        result = await HostessCodex.request('voice/' + path, { id, ...data })
      } else {
        const response = await fetch(url + path, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, ...data }),
          ...(path === 'stop' ? { keepalive: true } : { signal: abort.signal }),
        })
        result = await response.json()
      }
      if (result.error === 'login') throw new Error('login')
      if (!result.ok && !result.sdp) throw new Error('voice')
      return result
    }
    function stop(state) {
      if (closed) return
      closed = true
      clearTimeout(timer)
      clearTimeout(tail)
      clearTimeout(opening)
      abort.abort()
      recorder?.disconnect()
      recorder?.port?.close()
      source?.disconnect()
      if (audio) {
        audio.pause()
        audio.srcObject = null
      }
      if (channel) channel.onmessage = null
      channel?.close()
      peer?.close()
      silence?.stop()
      output?.stream.getTracks().forEach(track => track.stop())
      context?.close().catch(() => {})
      if (requested) rpc('stop').catch(() => {})
      if (state) report(state)
    }
    const fail = (error) => {
      if (error?.message === 'login') return stop('login')
      stop(!current ? 'connect' : 'error')
    }
    function arm(ms) {
      clearTimeout(timer)
      timer = setTimeout(fail, ms)
    }
    function read() {
      if (closed || current) return
      current = next()
      if (!current) return stop('done')
      clearTimeout(opening)
      frames = []
      turn = null
      finished = audible = false
      lastSound = 0
      arm(16000)
      rpc('read', { text: current }).catch(fail)
    }
    // The final transcript can arrive before playout reaches its last word.
    async function drained() {
      if (closed) return
      if (!audible) return fail()
      if (performance.now() - lastSound < 280) {
        tail = setTimeout(drained, 100)
        return
      }
      clearTimeout(timer)
      const samples = encode(frames, context.sampleRate)
      if (!samples) return fail()
      try { await commit(samples, context.sampleRate) }
      catch { return stop('storage') }
      if (closed) return
      current = null
      read()
    }
    const words = s => s.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]/gu, '')
    function event(e) {
      let item
      try { item = JSON.parse(e.data) } catch { return }
      if (item.type === 'error') return fail()
      if (item.type === 'session.started') return read()
      if (item.turn?.role !== 'assistant') return
      if (!current || (turn && turn !== item.turn.id)) return fail()
      turn = item.turn.id
      if (item.type !== 'turn.done' || finished) return
      finished = true
      if (!item.turn.transcript || words(item.turn.transcript) !== words(current)) return fail()
      tail = setTimeout(drained, 520)
    }
    async function connect() {
      arm(25000)
      peer = new RTCPeerConnection({ iceServers: [] })
      context = new AudioContext({sampleRate: 24000})
      function capture(samples) {
        if (!current || closed) return
        frames.push(samples)
        if (!samples.some(v => Math.abs(v) > .006)) return
        lastSound = performance.now()
        if (!audible) {
          audible = true
          arm(90000)
        }
      }
      try {
        await context.audioWorklet.addModule(moduleURL)
        if (closed) return
        recorder = new AudioWorkletNode(context, 'hostess-recorder')
        recorder.port.onmessage = event => capture(event.data)
      } catch {
        if (closed) return
        // Some embedded WebKit builds cannot load a local worklet.
        recorder = context.createScriptProcessor(2048, 1, 1)
        recorder.onaudioprocess = event => capture(event.inputBuffer.getChannelData(0).slice())
      }
      // Both recorders leave the output buffer entirely zeroed.
      recorder.connect(context.destination)
      // Realtime v3 needs a running audio clock. The outbound samples are
      // constant zero. There is deliberately no capture device or microphone.
      output = context.createMediaStreamDestination()
      silence = context.createConstantSource()
      silence.offset.value = 0
      silence.connect(output)
      silence.start()
      peer.addTrack(output.stream.getAudioTracks()[0], output.stream)
      await context.resume()
      if (closed) return
      peer.ontrack = ({ track }) => {
        if (closed || source || track.kind !== 'audio') return
        // Attach a muted media element so Chromium clocks incoming RTP even
        // when the Web Audio recorder produces only silence.
        audio = new Audio()
        audio.muted = true
        audio.srcObject = new MediaStream([track])
        audio.play().catch(fail)
        source = context.createMediaStreamSource(audio.srcObject)
        source.connect(recorder)
      }
      peer.onconnectionstatechange = () => {
        if (['failed', 'closed'].includes(peer.connectionState)) fail()
      }
      channel = peer.createDataChannel('oai-events')
      channel.onopen = () => {
        if (!closed && !current) opening = setTimeout(read, 1200)
      }
      channel.onmessage = event
      channel.onclose = fail
      channel.onerror = fail
      await peer.setLocalDescription(await peer.createOffer())
      if (closed) return
      requested = true
      const answer = await rpc('start', { sdp: peer.localDescription.sdp })
      if (closed) return
      arm(10500)
      await peer.setRemoteDescription({ type: 'answer', sdp: answer.sdp })
    }
    connect().catch(fail)
    return stop
  }

  // A port belongs to one utterance. Navigation and tab teardown disconnect
  // it even if the original content script can no longer run its cleanup.
  function listen(name) {
    let active
    chrome.runtime.onConnect.addListener(port => {
      const sender = port.sender
      if (port.name !== name || sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0) return
      let stop
      const send = state => {
        try { port.postMessage(state) } catch { stop?.() }
      }
      port.onDisconnect.addListener(() => {
        stop?.()
        if (active?.port === port) active = null
      })
      port.onMessage.addListener(parts => {
        if (parts === 'stop') return stop?.()
        if (stop || !Array.isArray(parts) || !parts.length || parts.length > 40 ||
            parts.some(p => typeof p !== 'string' || !p || p.length > 700)) return send('error')
        active?.stop()
        stop = play(parts, send)
        active = { port, stop: () => { stop(); send('done') } }
      })
      send('ready')
    })
  }
  globalThis.HostessSpeaker = { prepare, play, listen }
})()
