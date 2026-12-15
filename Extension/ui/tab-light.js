// One surface behind the carousel. Buttons keep their native hit areas, focus and icons.
;(() => {
  const silver = [[.46, .46, .46], [.92, .92, .92]]
  const sample = document.createElement('canvas')
  sample.width = sample.height = 32
  let ctx

  // Compare perceptual distances in OKLab. Keep the original sRGB values for rendering.
  function lab(rgb) {
    const [r, g, b] = rgb.map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)
    const l = Math.cbrt(.412222 * r + .536333 * g + .051446 * b)
    const m = Math.cbrt(.211903 * r + .680700 * g + .107397 * b)
    const s = Math.cbrt(.088302 * r + .281719 * g + .629979 * b)
    return [
      .210454 * l + .793618 * m - .004072 * s,
      1.977998 * l - 2.428592 * m + .450594 * s,
      .025904 * l + .782772 * m - .808676 * s,
    ]
  }

  function palette(img) {
    ctx ??= sample.getContext('2d', { willReadFrequently: true })
    ctx.clearRect(0, 0, 32, 32)
    // Upsampling a tiny PNG must not invent colours along adjacent edges.
    ctx.imageSmoothingEnabled = img.naturalWidth > 32
    ctx.drawImage(img, 0, 0, 32, 32)
    const pixels = ctx.getImageData(0, 0, 32, 32).data
    const bins = new Map()
    let ink = 0, light = 0, total = 0
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2], a = pixels[i + 3] / 255
      if (a < .15) continue
      ink += a
      light += a * (.21 * r + .72 * g + .07 * b)
      const spread = Math.max(r, g, b) - Math.min(r, g, b)
      if (spread < 18) continue
      const key = (r >> 3) << 10 | (g >> 3) << 5 | (b >> 3)
      if (!bins.has(key)) bins.set(key, { rgb: [r / 255, g / 255, b / 255], weight: 0 })
      const weight = a * (.25 + .75 * spread / 255)
      bins.get(key).weight += weight
      total += weight
    }
    // Give low-contrast glyphs a shadow, without recolouring the glyph itself.
    img.classList.toggle('dark-ink', light < ink * 65)
    img.classList.toggle('light-ink', light > ink * 195)
    if (!ink || total < ink * .015) return silver

    // Merge close shades around the most frequent real pixels. A small
    // antialiased fringe should not displace a distinct colour in the mark.
    const byWeight = (a, b) => b.weight - a.weight
    const groups = []
    for (const bin of [...bins.values()].sort(byWeight)) {
      const [l, a, b] = lab(bin.rgb)
      const near = groups.find(c => (l - c.l) ** 2 + (a - c.a) ** 2 + (b - c.b) ** 2 < .085 ** 2)
      if (near) near.weight += bin.weight
      else groups.push({ ...bin, l, a, b })
    }
    return groups.sort(byWeight).filter((c, i) => !i || c.weight >= total * .04)
      .slice(0, 4).map(c => c.rgb)
  }

  const fragment = `#version 300 es
    precision highp float;
    uniform vec2 size, pointer;
    uniform vec3 primary, flare, leftTint, rightTint;
    uniform float offset, age, direction;
    uniform bool daylight;
    in vec2 uv;
    out vec4 color;

    float bell(float x) { return exp(-x*x); }
    void main() {
      // Rounded glass, in card widths. The bevel bends light back into the face.
      vec2 p = (uv-.5)*size/size.x;
      vec2 q = abs(p)-.5*size/size.x+.185;
      vec2 corner = max(q,0.);
      float d = .185-length(corner)-min(max(q.x,q.y),0.);
      float cover = smoothstep(-.6,.6,d*size.x);
      if (cover == 0.) discard;
      // White cards get a faint CSS stroke. Dark glass retains its reflected edge.
      float focus = clamp(1.-abs(offset),0.,1.);
      float energy = smoothstep(.01,.75,focus);
      vec3 surface = daylight ? vec3(1.) : vec3(24./255.);
      float sideWeight = smoothstep(-.06,.06,q.x-q.y);
      vec2 normal = sign(p)*normalize(corner+.002*vec2(sideWeight,1.-sideWeight));
      float t = max(0.,age);
      float line = 1.-smoothstep(.12,1.32,d*size.x);
      float view = .19*pointer.x-.36*offset+.055*sin(1.6*t);
      float glint = dot(normal,normalize(vec2(-.76+view,1.)));
      float edge = .135+.54*pow(max(0.,glint),3.)+.18*pow(max(0.,-glint),6.);
      if (!daylight) surface += vec3(.78*edge*line);
      if (energy == 0.) {
        color = vec4(surface,1.)*cover;
        return;
      }

      float bevel = bell(d/.078);
      vec2 lens = uv-normal*(.061*bevel+.024*bell(d/.16));
      float x = lens.x-.5, y = lens.y;
      float still = float(age < 0.);
      // The floor lights first. The body follows, leans into the slide and settles.
      float arrival = mix(smoothstep(.018,.245,t),1.,still);
      float surge = bell((t-.29)/.31)*(1.-still);
      float swing = direction*sin(11.*t-.6)*exp(-2.65*t)*(1.-still);
      float tilt = -.23*offset+.18*swing+.06*pointer.x;
      float swell = .038*sin(4.9*x+2.45*t)+.019*sin(7.2*x-1.7*t+.75);
      float level = .365+.061*surge+.018*pointer.y+swell-.16*x*x;
      float rise = smoothstep(.015,1.,focus)*(.52+.48*arrival);
      float height = mix(-.033,level,rise)+tilt*x;
      // Two diffuse fronts, slightly separated in depth.
      float body = 1.-smoothstep(height-.132,height+.081,y);
      float halo = 1.-smoothstep(height-.04,height+.19,y+.038*sin(4.*x+t));
      float foot = bell(uv.y/(.034+.09*rise));

      // A delayed, hotter pool moves independently under the coloured front.
      float cx = .16*sin(1.78*t+.3)+.08*sin(3.02*t)-.23*swing+.14*pointer.x;
      float depth = .112+.092*surge+.031*cos(2.6*t)+.028*pointer.y;
      float dome = depth-.57*(x-cx)*(x-cx)+.035*sin(6.*x-2.8*t);
      float core = (1.-smoothstep(dome-.105,dome+.097,uv.y))*
                   smoothstep(.42,.99,focus)*(.16+.84*arrival);
      float spill = bell((x+.52*cx+.19)/.31)*bell((uv.y-.043)/.108);

      // Extra colours flow around the two curved sides of the same pool.
      // A missing side uses the primary colour, leaving no extra band.
      float flow = x+.064*sin(7.*y-1.5*t)+.08*swing+.04*pointer.x;
      vec3 base = mix(primary,leftTint,smoothstep(.065,.32,-flow));
      base = mix(base,rightTint,smoothstep(.065,.32,flow));

      // Repeated reflections at the curved sides. Keep the centre almost black.
      float side = abs(normal.x);
      float left = .5+.5*normal.x*sin(1.55*t+.8);
      float lift = .40+.11*sin(2.25*t+normal.x)+.23*normal.x*tilt;
      float wall = (.55*bevel+.38*bell((d-.032)/.114)+.13*bell(d/.22))*
                   (.105+.28*bell((y-lift)/.31)+.15*left);
      vec3 reflected = mix(base,flare,.08+.34*left+.23*foot);
      vec3 rim = reflected*wall*(1.-.72*body);
      rim += mix(base,vec3(1.),.36)*side*bell((d-.024)/.059)*
             (.06+.25*bell((y-.24+.18*tilt)/.22))*(1.-.55*body);
      rim += base*.24*bell((d-.02)/.065)*bell((x-view-.12)/.29)*smoothstep(.78,1.,y);
      vec3 glass;
      if (daylight) {
        // In daylight the same light travels through a milky white backing.
        // Tint its shadows, preserving white highlights along the curved lip.
        float density = clamp(.75*body+.14*halo+.13*foot,0.,1.);
        float chroma = max(base.r,max(base.g,base.b))-min(base.r,min(base.g,base.b));
        density *= mix(.64,1.,smoothstep(.0,.4,chroma));
        vec3 pigment = mix(base,flare,clamp(.88*core+.20*spill,0.,1.));
        float scatter = max(rim.r,max(rim.g,rim.b));
        vec3 milk = vec3(1.)-(1.-reflected)*(.74*scatter+.06*halo);
        milk = mix(milk,pigment,density);
        milk = mix(milk,vec3(1.),.28*foot+.15*bevel+.12*spill);
        glass = milk;
      } else {
        vec3 field = base*(.76*body+.18*halo+.12*foot);
        field += base*.14*bell((y-height+.14)/.12)*bell((x+.23-.12*sin(2.8*t))/.28);
        field = mix(field,flare,core*.94);
        field += flare*spill*.22*rise;
        field = mix(field,vec3(1.),foot*(.12+.25*core+.12*spill));
        glass = vec3(.012)+field+rim;
      }
      glass += vec3(daylight ? edge*.32-.14 : edge)*line;
      float grain = fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
      glass += (grain-.5)*.006;
      color = vec4(mix(surface,min(glass,1.),energy),1.)*cover;
    }`

  window.installTabLight = (track, reduced) => {
    const canvas = document.createElement('canvas')
    canvas.className = 'orbitLight'
    canvas.setAttribute('aria-hidden', 'true')
    track.before(canvas)
    const gl = canvas.getContext('webgl2', { antialias: false, depth: false })
    let uniforms, frame, selected, start = 0, last = 0, cards
    let mouseX = 0, mouseY = 0, xTilt = 0, yTilt = 0
    function init() {
      if (!gl) return
      const vertex = `#version 300 es
        out vec2 uv;
        void main() {
          uv = vec2(gl_VertexID==1 ? 2. : 0.,gl_VertexID==2 ? 2. : 0.);
          gl_Position = vec4(uv*2.-1.,0.,1.);
        }`
      const program = gl.createProgram()
      for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
        const shader = gl.createShader(type)
        gl.shaderSource(shader, source)
        gl.compileShader(shader)
        gl.attachShader(program, shader)
        gl.deleteShader(shader)
      }
      gl.linkProgram(program)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return
      gl.useProgram(program)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      const names = ['size', 'primary', 'flare', 'leftTint', 'rightTint', 'offset', 'age', 'direction', 'pointer', 'daylight']
      uniforms = Object.fromEntries(names.map((k) => [k, gl.getUniformLocation(program, k)]))
      update()
    }
    function measure(now) {
      const current = track.querySelector('[aria-current=true]')
      if (current !== selected) {
        selected = current
        start = now
        // Keep the outgoing wave in its own phase, including during reversals.
        if (current && (!current.litAt || now - current.litAt > 300)) {
          current.litAt = now
          current.lean = Math.sign(current.start || 0)
        }
      }
      const bounds = track.getBoundingClientRect()
      if (!bounds.width || !bounds.height) return []
      const ratio = Math.min(2, devicePixelRatio)
      const width = Math.round(bounds.width * ratio), height = Math.round(bounds.height * ratio)
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
      return Array.from(track.children, (button) => {
        const box = button.getBoundingClientRect()
        const x = Math.round((box.left - bounds.left) * ratio)
        const y = Math.round((bounds.bottom - box.bottom) * ratio)
        const w = Math.round(box.width * ratio), h = Math.round(box.height * ratio)
        const offset = selected ? (x + w / 2 - width / 2) / Math.max(w, 1) : 1
        return { button, x, y, w, h, offset }
      }).sort((a, b) => a.w - b.w)
    }
    function draw(now) {
      frame = null
      if (!uniforms || document.hidden) return
      // Only the slow drift continues after the slide. Avoid layout reads and
      // drawing at the full refresh rate of a ProMotion display while idle.
      if (cards && now - start > 900 && now - last < 32) {
        frame = requestAnimationFrame(draw)
        return
      }
      if (!cards) cards = measure(now)
      if (!cards.length) return
      const damping = 1 - Math.exp(-Math.max(0, now - last) / 125)
      last = now
      xTilt = reduced.matches ? 0 : xTilt + (mouseX - xTilt) * damping
      yTilt = reduced.matches ? 0 : yTilt + (mouseY - yTilt) * damping
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.uniform1i(uniforms.daylight, document.documentElement.dataset.theme !== 'dark')
      gl.uniform2f(uniforms.pointer, xTilt, yTilt)
      for (const { button, x, y, w, h, offset } of cards) {
        const [primary, flare, left = primary, right = primary] = button.palette || silver
        const age = reduced.matches || !button.litAt ? -1 : (now - button.litAt) / 1000
        gl.viewport(x, y, w, h)
        gl.uniform1f(uniforms.direction, button.lean || 0)
        gl.uniform1f(uniforms.age, age)
        gl.uniform2f(uniforms.size, w, h)
        gl.uniform3fv(uniforms.primary, primary)
        gl.uniform3fv(uniforms.flare, flare)
        gl.uniform3fv(uniforms.leftTint, left)
        gl.uniform3fv(uniforms.rightTint, right)
        gl.uniform1f(uniforms.offset, offset)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
      }
      canvas.classList.add('ready')
      if (cards.some(({ button }) => button.motion)) update()
      else if (selected && !reduced.matches) frame = requestAnimationFrame(draw)
    }
    function update() {
      cards = null
      if (uniforms && !frame && !document.hidden) frame = requestAnimationFrame(draw)
    }
    track.addEventListener('pointermove', (e) => {
      if (!uniforms || reduced.matches || !selected) return
      const box = selected.getBoundingClientRect()
      if (!box.width || !box.height) return
      const tilt = (pos) => Math.max(-1, Math.min(1, 2 * pos - 1))
      mouseX = tilt((e.clientX - box.left) / box.width)
      mouseY = tilt((box.bottom - e.clientY) / box.height)
    })
    track.addEventListener('pointerleave', () => { mouseX = mouseY = 0 })
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault()
      uniforms = null
      canvas.classList.remove('ready')
    })
    canvas.addEventListener('webglcontextrestored', init)
    new ResizeObserver(update).observe(track)
    new MutationObserver(update).observe(document.documentElement, {
      attributes: true, attributeFilter: ['data-theme'],
    })
    document.addEventListener('visibilitychange', update)
    reduced.addEventListener('change', update)
    init()
    return {
      update,
      tint(button, img) {
        let colors = silver
        if (img) {
          try {
            colors = palette(img)
          } catch {
            // A non-readable SVG must not taint the next icon sample.
            sample.width = 32
          }
        }
        // A single hue can brighten towards white without adding a new hue.
        if (colors.length === 1) colors.push(colors[0].map(c => c + (1 - c) * .42))
        button.palette = colors
        const names = ['--base', '--flare', '--left-tint', '--right-tint']
        names.forEach((name, i) => {
          const rgb = colors[i]
          if (rgb) button.style.setProperty(name, 'rgb(' + rgb.map(c => Math.round(c * 255)).join(' ') + ')')
          else button.style.removeProperty(name)
        })
        update()
      },
    }
  }
})()
