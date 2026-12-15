import createOrbit from './orbit/runtime/orbit-characters.mjs'
import {ActivityKind, ActivityTheme, Category, Quality} from './orbit/runtime/orbit-enums.mjs'
import {CharacterActivityController} from './orbit/player/activity.mjs'

// Only the appearance of the selected Dot is needed. Do not copy ChatGPT
// profile identifiers, transcripts, account settings or download URLs.
const appearance = [
  [Category.Shape, 'blossie'], [Category.Color, 'blue'], [Category.Eyes, 'sparkle_capsules'],
  [Category.Eyewear, 'monocle'], [Category.Accessory, 'beret'],
]
const {Ready, Thinking, NeedsInput, EyeSmile, ReadBelow, CuriousTilt} = ActivityKind
// Orbit owns the poses, gaze, transitions, timing and shuffle of a cycle.
// The lesson supplies the event instead of ChatGPT's conversation turn.
const reactions = {
  idle: [Ready, ['breathe', 'look-around', 'double-blink'], [4000,8000]],
  speaking: [Ready, ['slow-nod', 'curious-tilt', 'lean-closer', 'double-blink'], [350,900]],
  thinking: [Thinking, ['thinking-inspecting', 'thinking-considering-two-options'], [800,1400]],
  waiting: [NeedsInput],
  reading: [ReadBelow],
  done: [EyeSmile],
  error: [CuriousTilt],
}

const surface = document.querySelector('canvas')
const output = document.createElement('canvas')
output.width = output.height = 138
const view = output.getContext('2d', {willReadFrequently:true})
view.globalCompositeOperation = 'copy'
const controller = new CharacterActivityController()
let engine, character, initialization, active, timeout, sequence = 0, first = true

async function init() {
  // The native renderer submits asynchronously. Retain the completed
  // framebuffer until it has been copied for this particular tooltip.
  const gl = surface.getContext('webgl2', {alpha:true,antialias:false,preserveDrawingBuffer:true})
  if (!gl || !crossOriginIsolated) throw Error('No threaded renderer')
  engine = await createOrbit({locateFile:name => new URL('./orbit/runtime/' + name, import.meta.url).href})
  character = new engine.Character('#character', surface.width, surface.height, {activities:true,readyFirst:true})
  if (!controller.bind(character)) throw Error('No activity controller')
  character.setQuality(Quality.Compact)
  character.setDisplayScale(2)
  character.setConstrained(true)
  for (const [category, value] of appearance) {
    if (!character.select(category,value)) throw Error('Unsupported Dot appearance')
  }
  character.setDepth(0.5)
  character.setActive(false)
}

function pause() {
  active = undefined
  clearTimeout(timeout)
  character?.setActive(false)
}
function fail() {
  active?.send('failed')
  pause()
}
surface.addEventListener('webglcontextlost', fail)

async function play({state, dark}, send) {
  if (!Object.hasOwn(reactions,state)) return
  const session = active = {send}
  clearTimeout(timeout)
  try {
    await (initialization ??= init())
    if (active !== session) return
    character.setActive(true)
    character.setActivityTheme(dark ? ActivityTheme.Dark : ActivityTheme.Light)
    const [kind,motions,restMs] = reactions[state]
    controller.requested = {kind,turnId:String(++sequence)}
    controller.motion = motions ? {cycle:{motions,excluded:[],restMs,gentleFloat:true}} : null
    if (!controller.apply(character,engine,false)) throw Error('Unsupported Dot activity')
    draw()
  } catch {
    if (active === session) fail()
  }
}

// The tooltip requests another frame only after drawing the previous one.
// Keep drawing locally while the model and the asynchronous GPU warm up.
function draw() {
  if (!active || !character) return
  clearTimeout(timeout)
  try {
    const admitted = character.render(performance.now()/1000)
    if (character.renderError() || character.preparationStats().failed) return fail()
    if (admitted) {
      const inset = (surface.width - output.width) / 2
      view.drawImage(surface,inset,inset,output.width,output.height,0,0,output.width,output.height)
      if (!first || view.getImageData(69,69,1,1).data[3]) {
        first = false
        active.send(output.toDataURL('image/webp',0.94).split(',')[1])
        return
      }
    }
    timeout = setTimeout(draw,40)
  } catch { fail() }
}
window.orbit = { play, draw, pause, close() {
  pause()
  character?.delete()
  character = undefined
} }
