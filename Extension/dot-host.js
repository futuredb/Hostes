// The voice document is shared. Give the threaded renderer a separate
// lifetime so a closed lesson cannot leave WebGL or its wasm worker alive.
;(() => {
  let frame, release, current
  function dispose() {
    clearTimeout(release)
    frame?.contentWindow?.orbit?.close()
    frame?.remove()
    frame = undefined
  }
  function pause(port) {
    if (current !== port) return
    current = undefined
    frame?.contentWindow?.orbit?.pause()
    // Reuse a warm renderer across a page navigation in the same lesson.
    release = setTimeout(dispose, 6000)
  }
  chrome.runtime.onConnect.addListener(port => {
    const sender = port.sender
    if (port.name !== 'hostess-dot' || sender?.id !== chrome.runtime.id ||
        !sender.tab || sender.frameId !== 0) return
    current?.disconnect()
    current = port
    clearTimeout(release)
    let latest
    const send = packet => {
      if (current !== port) return
      try { port.postMessage(packet) } catch { pause(port) }
    }
    const play = () => {
      if (current === port && latest) frame?.contentWindow?.orbit?.play(latest, send)
    }
    port.onMessage.addListener(message => {
      if (current !== port) return
      if (message === 'draw') frame?.contentWindow?.orbit?.draw()
      else if (typeof message?.state === 'string') {
        latest = message
        play()
      }
    })
    port.onDisconnect.addListener(() => pause(port))
    if (!frame) {
      frame = document.createElement('iframe')
      frame.src = 'dot-frame.html'
      document.body.append(frame)
    }
    frame.onload = () => {
      if (frame?.contentWindow?.orbit) play()
      else send('failed')
    }
    send('ready')
  })
})()
