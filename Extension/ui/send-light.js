// The light lives on its own surface below the conversation. In the idle
// state it draws one frame, including after a theme or viewport change.
;(() => {
  const fragment = `#version 300 es
    precision highp float;
    uniform vec2 size;
    uniform float t, field, dark, occupied, tint;
    uniform vec3 tones[4];
    out vec4 color;

    float sat(float x) { return clamp(x, 0., 1.); }
    float bell(float x) { return exp(-x*x); }
    float hash(vec2 p) {
      vec3 a = fract(p.xyx * vec3(.1031,.1030,.0973));
      a += dot(a, a.yzx+33.33);
      return fract((a.x+a.y)*a.z);
    }
    float noise(vec2 p) {
      vec2 f = fract(p), i = floor(p);
      f = f*f*(3.-2.*f);
      return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
                 mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
    }
    float fog(vec2 p) {
      return .6*noise(p)+.28*noise(p*2.13+7.1)+.12*noise(p*4.21-3.2);
    }
    float segment(vec2 p, vec2 a, vec2 b) {
      vec2 d = b-a;
      return length(p - a - d*sat(dot(p-a,d)/dot(d,d)));
    }
    void main() {
      // Work in widths, origin at bottom centre. The browser clips the
      // panel to its own corners. Light both edges all the way to the cut.
      vec2 p = (gl_FragCoord.xy - vec2(.5*size.x,0.))/size.x;
      float h = size.y/size.x, x = p.x, y = p.y;
      if (t < 0. && y > .74) { color = vec4(0.); return; }
      vec2 edges = vec2(.5-abs(x), min(y,h-y));
      // Blend the falloff at the corners without a diagonal seam.
      float d = edges.x*edges.y / length(edges);
      float idle = (1.-smoothstep(.065,.64,y));
      vec3 left = mix(vec3(.87,.82,1.), vec3(.42,.28,.96), smoothstep(.04,.48,y));
      vec3 right = mix(vec3(.03,.69,1.),vec3(.06,.31,.98),smoothstep(.08,.57,y));
      vec3 rim = mix(left,vec3(.32,.59,.96),smoothstep(-.45,-.14,x));
      rim = mix(rim,right,smoothstep(.0,.34,x));
      rim += vec3(.45,.28,.16)*bell((x-.49)/.055)*bell((y-.084)/.077);
      rim += vec3(.12,.07,.14)*bell((x+.45)/.07)*bell((y-.14)/.2);
      float power = .51*bell(d/.038)+.31*bell(d/.074)+.22*exp(-d/.14);
      vec3 glow = rim * power * idle;
      glow += vec3(.09,.135,.21)*bell((y-.092)/.17)*bell(x/.34);
      glow += vec3(.055,.025,.14)*bell((y-.26)/.19)*bell((x+.34)/.16);
      float flash = 0.;
      if (t >= 0.) {
        float lift = smoothstep(.04,.52,t);
        float settle = smoothstep(1.63,1.95,t);
        float fade = smoothstep(2.4,3.24,t);
        float burst = smoothstep(0.,.14,t)*(1.-smoothstep(.14,.56,t));
        float flight = lift*(1.-settle);
        glow *= 1.-.83*lift*(1.-fade);
        float flare = y - .4*t + .36*x*x;
        glow += (vec3(.37,.25,1.) + vec3(.32,.45,.3)*bell(x/.30)) *
                burst * (.98*bell(flare/.052)+.52*bell(flare/.148));

        float reach = min(.87, .43*h);
        float rise = 1. - pow(1.-smoothstep(.19,.88,t),1.75);
        float peak = mix(.015,reach*.86,rise)+reach*.14*smoothstep(.75,1.9,t);
        vec2 q = vec2(x, (y-peak)*(.84/reach));
        if (t < 2. && y < peak+.67) {
          vec2 uv = p*vec2(4.1,4.7)-vec2(t*.18,t*.83);
          float drift = fog(uv*.72 + vec2(.6*t,-1.4));
          float clouds = fog(uv+vec2(drift*2.12,drift*1.45));
          float arc = q.y+.82*x*x-.048*sin(8.*x+3.*t)+.16*(clouds-.5);
          float vapor = 1.-smoothstep(.13,.49,arc);
          float core = bell((x+.11*(drift-.51))/(.13+.23*abs(q.y)));
          vec3 sky = mix(vec3(.32,.26,.94),vec3(.04,.49,1.),smoothstep(-.3,.3,x+drift*.28-.12));
          sky = mix(vec3(.235,.19,.69),sky,smoothstep(-.66,.06,arc));
          vec3 haze = sky*(.39+.89*clouds)*(.61+.39*bell(arc/.24));
          haze += vec3(.38,.28,.51)*core*bell((q.y+.24)/.42)*(.32+clouds*.74);
          haze += vec3(.15,.26,.5)*bell(arc/.095)*(.15+.68*clouds);
          haze += vec3(.42,.16,.21)*bell((x+.27)/.15)*bell((arc-.14)/.3)*drift;
          float trail = max(0.,-q.y);
          float beam = bell((x+.053*(clouds-.5))/(.037+trail*.18));
          haze += vec3(.26,.25,.32)*beam*bell(trail/.32)*(1.-smoothstep(0.,.14,q.y));
          float rainbow = bell((arc+.29+.05*(clouds-.5))/.062)*bell((x-.13)/.135);
          haze += vec3(-.3,.16,.19)*rainbow*bell((t-.87)/.38);
          glow += haze*vapor*flight*.9;

          // A soft white core with blue scatter, contracting as it rises.
          float scale = (1.12-.44*smoothstep(.48,1.72,t)) * (1.-.84*settle);
          vec2 a = vec2(abs(q.x),q.y)/scale;
          a.y += .016*(noise(vec2(x*22.,t*6.))-.5);
          float s = min(segment(a,vec2(0),vec2(.224,-.101)),
                        segment(a,vec2(0),vec2(0,-.151)));
          float plume = (.65+.35*clouds)*bell((a.y+.17)/.12)*bell(a.x/.047);
          float bright = .85*bell(s/(.031-.026*x))+.21*bell(s/.064)+.17*plume;
          glow = mix(glow, vec3(.92,.93,1.),sat(bright*flight*(1.-smoothstep(1.65,1.86,t))));
          flash += bright*flight;
        }
        if (t >= 1.78) {
          vec2 r = p - vec2(0.,reach);
          float radius = length(r);
          float wave = smoothstep(1.78,1.95,t)*(1.-smoothstep(2.11,2.54,t));
          float front = radius-(t-1.8)*max(h-reach,1.)*1.44;
          float tilt = sin(atan(r.y,r.x)*4.+2.*t);
          vec3 hue = mix(vec3(.47,.32,1.),vec3(.02,.59,1.),.5+.5*tilt);
          glow += (hue*.52*bell((front+.034)/.083)+vec3(.35,.22,.20)*bell((front-.045)/.077))*wave;
          float wash = smoothstep(1.97,2.51,t)*(1.-fade);
          vec3 tint = mix(vec3(.46,.36,.94),vec3(.015,.47,.88),.5+.5*sin(5.*y+6.*x-3.*t));
          glow += (tint*(.42*bell(d/.026)+.25*exp(-d/.064))+vec3(.45,.42,.5)*exp(-d/.012))*wash;
        }
      }
      glow += (hash(gl_FragCoord.xy)-.5)*.006;
      // Keep type legible when an answer arrives during the upward sweep.
      float beneathText = smoothstep(occupied-.16, occupied, y);
      glow *= 1. - .8 * beneathText * smoothstep(field+.015, field+.13, y);
      // Use the same four stops for the resting edge and the send animation.
      float u = x+.5+.06*sin(5.*y-2.*max(t,0.));
      vec3 hue = mix(tones[0],tones[1],smoothstep(.06,.38,u));
      hue = mix(hue,tones[2],smoothstep(.33,.67,u));
      hue = mix(hue,tones[3],smoothstep(.62,.94,u));
      // Where two edges meet, limit intensity without clipping individual
      // channels. Only the moving arrow contributes a white highlight.
      float peak = max(glow.r,max(glow.g,glow.b));
      float amount = sat(peak);
      if (dark > .5) {
        vec3 lit = mix(hue,vec3(.96,.97,1.),smoothstep(.15,.92,flash));
        color = vec4(mix(glow/max(1.,peak),lit*amount,tint),1.);
      } else {
        vec3 daylight = mix(vec3(.44,.35,.96),vec3(.14,.6,1.),smoothstep(-.4,.38,x));
        color = vec4(mix(daylight,hue,tint)+vec3(.65)*flash, amount*mix(.42,.57,tint));
      }
    }`
  window.installSendLight = function (composer) {
    const canvas = document.createElement('canvas')
    canvas.id = 'sendLight'
    canvas.setAttribute('aria-hidden', 'true')
    document.body.prepend(canvas)
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: false })
    const chat = document.getElementById('chat')
    let program, uniforms, frame, start, cancelSelection, tintStart
    let stops = null
    function setPalette(colors) {
      if (!colors) {
        stops = null
        tintStart = null
        for (let i = 0; i < 4; i++) canvas.style.removeProperty('--tone' + i)
      } else {
        const [base, flare, left = base, right = flare] = colors
        const tones = [left, base, flare, right]
        stops = new Float32Array(tones.flat())
        tones.forEach((rgb, i) => canvas.style.setProperty('--tone' + i,
          'rgb(' + rgb.map(c => Math.round(c * 255)).join(' ') + ')'))
        tintStart ??= performance.now()
      }
      paint()
    }

    // Read the source positions before pinning. Pinning itself is synchronous:
    // the outgoing cards are inert and the composer is usable throughout.
    function prepareSelection(card) {
      if (!card || reduced.matches || document.hidden) return
      const inputs = document.getElementById('inputs')
      const context = document.getElementById('chatContext')
      const intro = chat.querySelector('.intro')
      const oldTop = intro?.getBoundingClientRect().top
      const rowTop = inputs.getBoundingClientRect().top
      const rect = card.getBoundingClientRect()
      const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2
      const reach = Math.hypot(Math.max(x, innerWidth-x), Math.max(y, innerHeight-y))
      const palette = card.palette || [[.6,.49,1], [.1,.7,1]]
      return () => {
        if (context.hidden) return
        const wave = document.createElement('div')
        wave.className = 'tab-wave'
        wave.setAttribute('aria-hidden', 'true')
        wave.style.setProperty('--x', x + 'px')
        wave.style.setProperty('--y', y + 'px')
        for (let i = 0; i < 4; i++) {
          const rgb = palette[i % palette.length].map(c => Math.round(c * 255))
          wave.style.setProperty('--tint' + i, 'rgb(' + rgb.join(' ') + ' / 48%)')
        }
        document.body.append(wave)
        inputs.style.setProperty('--exit-top', rowTop + 'px')
        inputs.classList.add('departing')
        const animations = []
        const play = (el, frames, duration, delay = 0) => {
          animations.push(el.animate(frames, { duration, delay, fill: 'both' }))
        }
        const drift = (x / innerWidth - .5) * 22
        const radius = reach + 160
        play(wave, [
          { '--wave-radius': '0px', opacity: 0, transform: 'scaleY(.84)' },
          { '--wave-radius': radius*.13+'px', offset: .14, opacity: .98, transform: 'skewX(5deg) scaleY(.91)' },
          { '--wave-radius': radius*.5+'px', offset: .46, opacity: .94, transform: 'skewX(-4deg) scaleY(1.07)' },
          { '--wave-radius': radius*.82+'px', offset: .76, opacity: .72, transform: 'skewX(2deg)' },
          { '--wave-radius': radius+'px', opacity: 0, transform: 'none' },
        ], 820)
        play(inputs, [
          { opacity: 1, filter: 'blur(0)', transform: 'none' },
          { opacity: .92, filter: 'blur(2px)', transform: 'translateY(5px) scale(1.025)', offset: .25 },
          { opacity: 0, filter: 'blur(15px)', transform: 'translateY(-32px) scale(.94)' },
        ], 390)
        if (intro) {
          const dy = oldTop - intro.getBoundingClientRect().top
          play(intro, [
            { transform: 'translateY('+dy+'px)', filter: 'blur(0)', opacity: 1 },
            { transform: 'translate('+drift+'px,'+dy*.78+'px)', filter: 'blur(8px)', opacity: .12, offset: .35 },
            { transform: 'translate('+-drift*.4+'px,5px)', filter: 'blur(2px)', opacity: .7, offset: .72 },
            { transform: 'none', filter: 'blur(0)', opacity: 1 },
          ], 570)
        }
        // The wave reaches the controls at different times on short and tall panels.
        for (const el of [composer, document.querySelector('body > header')]) {
          const box = el.getBoundingClientRect()
          const distance = Math.hypot(innerWidth / 2 - x, box.top + box.height / 2 - y)
          const direction = box.top > y ? 1 : -1
          play(el, [
            { transform: 'none' },
            { transform: 'translate('+(-drift*.5)+'px,'+direction*6+'px) rotate('+drift*.12+'deg)', offset: .29 },
            { transform: 'translateY('+(-direction*3)+'px)', offset: .59 },
            { transform: 'none' },
          ], 355, Math.max(0, 750 * distance / radius - 100))
        }
        play(context, [
          { opacity: 0, filter: 'blur(8px)', transform: 'translateY(15px)' },
          { opacity: 1, filter: 'blur(0)', transform: 'translateY(-2px)', offset: .76 },
          { opacity: 1, filter: 'blur(0)', transform: 'none' },
        ], 320, 500)
        cancelSelection = () => {
          animations[0].onfinish = null
          animations.forEach(a => a.cancel())
          inputs.classList.remove('departing')
          inputs.style.removeProperty('--exit-top')
          wave.remove()
          cancelSelection = null
        }
        animations[0].onfinish = cancelSelection
      }
    }
    function init() {
      if (!gl) return
      const vertex = `#version 300 es
        void main(){
          vec2 p=vec2(gl_VertexID == 1 ? 3. : -1.,gl_VertexID == 2 ? 3. : -1.);
          gl_Position=vec4(p,0.,1.);
        }`
      const pass = gl.createProgram()
      for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
        const shader = gl.createShader(type)
        gl.shaderSource(shader, source)
        gl.compileShader(shader)
        gl.attachShader(pass, shader)
        gl.deleteShader(shader)
      }
      gl.linkProgram(pass)
      if (!gl.getProgramParameter(pass, gl.LINK_STATUS)) return
      program = pass
      gl.useProgram(program)
      uniforms = Object.fromEntries(['size','field','dark','t','occupied','tint','tones'].map(key => [key, gl.getUniformLocation(program, key)]))
      canvas.classList.add('ready')
      paint()
    }
    function paint(now = performance.now()) {
      if (!program) return
      cancelAnimationFrame(frame)
      const time = start == null ? -1 : Math.max(0, (now - start) / 1000)
      if (time >= 3.24 || reduced.matches) start = null
      const ratio = Math.min(window.devicePixelRatio, 1.5, 820 / innerWidth)
      const w = Math.round(innerWidth * ratio), h = Math.round(innerHeight * ratio)
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
        gl.viewport(0, 0, w, h)
      }
      gl.uniform2f(uniforms.size, w, h)
      gl.uniform1f(uniforms.t, start == null ? -1 : time)
      const progress = !stops || reduced.matches || start != null ? 1 : Math.min(1, Math.max(0, (now - tintStart - 155) / 350))
      if (stops) gl.uniform3fv(uniforms.tones, stops)
      gl.uniform1f(uniforms.tint, stops ? progress * progress * (3 - 2 * progress) : 0)
      let last = chat.lastElementChild
      if (last?.hidden) last = last.previousElementSibling
      const bottom = document.body.classList.contains('lesson') ? composer.offsetTop
        : last?.getBoundingClientRect().bottom || 0
      gl.uniform1f(uniforms.occupied, (innerHeight - bottom)/innerWidth)
      gl.uniform1f(uniforms.dark, document.documentElement.dataset.theme === 'dark' ? 1 : 0)
      gl.uniform1f(uniforms.field, (innerHeight-composer.getBoundingClientRect().top-composer.offsetHeight/2)/innerWidth)
      gl.drawArrays(gl.TRIANGLES,0,3)
      if (start != null || (stops && progress < 1)) frame = requestAnimationFrame(paint)
    }
    function stop() {
      cancelSelection?.()
      start = null
      paint()
    }
    canvas.addEventListener('webglcontextlost', e => {
      e.preventDefault()
      cancelAnimationFrame(frame)
      program = null
      canvas.classList.remove('ready')
    })
    canvas.addEventListener('webglcontextrestored', init)
    new ResizeObserver(() => paint()).observe(composer)
    new MutationObserver(() => paint()).observe(document.documentElement, { attributes:true, attributeFilter:['data-theme'] })
    addEventListener('resize', () => { cancelSelection?.(); paint() })
    document.addEventListener('visibilitychange', stop)
    reduced.addEventListener('change', stop)
    init()
    return {
      stop() {
        setPalette(null)
        stop()
      },
      setPalette,
      prepareSelection,
      send() {
        cancelSelection?.()
        if (reduced.matches) return
        if (!program) {
          canvas.animate([{ opacity: 1 }, { opacity: .3 }, { opacity: 1 }], { duration: 670 })
          return
        }
        start = performance.now()
        paint()
      },
    }
  }
})()
