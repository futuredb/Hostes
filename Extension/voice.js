HostessSpeaker.listen('hostess-voice')
// Late opt-in with the side panel closed. Only the extension worker can
// supply the saved steps. The playback port accepts no recording commands.
let job
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.tab || !msg.run) return
  if (msg.kind === 'voice-cancel' && job?.run === msg.run) job.controller.abort()
  if (msg.kind !== 'voice-record') return
  job?.controller.abort()
  const controller = new AbortController()
  job = { controller, run: msg.run }
  HostessSpeaker.prepare(HostessNarration.partsFor(msg.steps), controller.signal)
    .then(reply, () => reply('error'))
    .finally(() => { if (job?.controller === controller) job = null })
  return true
})
