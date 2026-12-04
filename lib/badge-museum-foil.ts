// Gallery-only foil overlay. The card ornament and untouched badge art are separate layers.
export type FoilPose = { pitch: number; yaw: number }
export type FoilStyle = { strength: number; roughness: number; bloomThreshold: number; bloomStrength: number; bloomRadius: number }
export const museumFoilDefaults: FoilStyle = { strength: 2.55, roughness: .56, bloomThreshold: .31, bloomStrength: .92, bloomRadius: 8.2 }

const vertexSource = `
attribute vec2 aPosition;
varying vec2 vPosition;
void main() {
  vPosition = aPosition * .5 + .5;
  gl_Position = vec4(aPosition, 0., 1.);
}`

const fragmentSource = `
precision mediump float;
varying vec2 vPosition;
uniform sampler2D uArt;
uniform sampler2D uMask;
uniform sampler2D uCardMask;
uniform vec2 uExtent;
uniform vec2 uPitchYaw;
uniform vec2 uPixel;
uniform float uMaskPresent;
uniform float uCard;
uniform float uStrength;
uniform float uRoughness;
uniform float uBloomThreshold;
uniform float uBloomStrength;
uniform float uBloomRadius;

vec3 rotated(vec3 p, vec2 a) {
  float sx = sin(a.x), cx = cos(a.x), sy = sin(a.y), cy = cos(a.y);
  vec3 q = vec3(p.x, cx*p.y-sx*p.z, sx*p.y+cx*p.z);
  return vec3(cy*q.x+sy*q.z, q.y, -sy*q.x+cy*q.z);
}

float material(vec2 cardUv) {
  if (min(cardUv.x,cardUv.y)<0. || max(cardUv.x,cardUv.y)>1.) return 0.;
  vec4 ornament = texture2D(uCardMask, cardUv);
  if (uCard > .5) return ornament.a * .94;
  vec2 uv = (cardUv-.5)/uExtent + .5;
  if (min(uv.x,uv.y)<0. || max(uv.x,uv.y)>1.) return 0.;
  vec4 art = texture2D(uArt, uv);
  vec4 mask = texture2D(uMask, uv);
  // Read independent linear mask intensity. Its own alpha and the art's alpha are separate gates.
  float grayscale = dot(mask.rgb, vec3(.2126,.7152,.0722)) * mask.a;
  // No mask is never a full-foil badge: only a very low-level existing bright neutral/metal sheen.
  float low = min(art.r,min(art.g,art.b));
  float fallback = smoothstep(.54,.91,low) * .13;
  return mix(fallback,grayscale,uMaskPresent) * art.a;
}

float highlight(vec2 uv) {
  float intensity = material(uv);
  if (intensity < .003) return 0.;
  vec2 p = (uv-.5)*mix(vec2(.86,.86),vec2(1.,1.4),uCard);
  vec3 surface = rotated(vec3(p*1.9,0.),uPitchYaw);
  vec3 view = normalize(vec3(0.,0.,2.75)-surface);
  vec3 key = normalize(vec3(.49,.56,1.18)-surface);
  vec2 grain = vec2(sin(uv.y*31.4 + uv.x*8.3),cos(uv.x*27.5 - uv.y*11.));
  vec3 n = rotated(normalize(vec3(.07*grain + p*.14,1.)),uPitchYaw);
  float exponent = mix(52.,12.,uRoughness);
  float mainLight = pow(max(0.,dot(n,normalize(key+view))), exponent);
  vec3 fill = normalize(vec3(-.82,-.38,.96)-surface);
  float secondLight = pow(max(0.,dot(n,normalize(fill+view))), exponent+5.) * .83;
  float tilt = length(uPitchYaw);
  float reflectance = 1. + .11*pow(1.-abs(dot(n,view)),2.);
  return clamp(intensity*max(mainLight,secondLight)*smoothstep(.033,.24,tilt)*reflectance*uStrength,0.,1.);
}

float glowAt(vec2 uv) {
  return max(0.,highlight(uv)-uBloomThreshold) / max(.1,1.-uBloomThreshold);
}
void main() {
  vec2 uv = vPosition;
  float h = highlight(uv);
  // A high-energy warm core, a short optical glow and thin diagonally spread glints.
  // All samples start on a lit stencil, so there is no full-plane or timed flash.
  vec2 core = uPixel*1.55;
  float hot = max(h,max(max(highlight(uv+vec2(core.x,0.)),highlight(uv-vec2(core.x,0.))),
                        max(highlight(uv+vec2(0.,core.y)),highlight(uv-vec2(0.,core.y))))) * .94;
  vec2 b = uPixel * uBloomRadius;
  float gx = max(glowAt(uv+vec2(b.x,0.)),glowAt(uv-vec2(b.x,0.)));
  float gy = max(glowAt(uv+vec2(0.,b.y)),glowAt(uv-vec2(0.,b.y)));
  float d1 = max(glowAt(uv+b*.65),glowAt(uv-b*.65));
  float d2 = max(glowAt(uv+vec2(b.x,-b.y)*.65),glowAt(uv+vec2(-b.x,b.y)*.65));
  float bloom = (glowAt(uv)*.45 + (gx+gy)*.26 + (d1+d2)*.22) * uBloomStrength;
  vec2 ray = b * 1.70;
  float flare = max(max(glowAt(uv+vec2(ray.x,0.)),glowAt(uv-vec2(ray.x,0.))),
                    max(glowAt(uv+vec2(0.,ray.y)),glowAt(uv-vec2(0.,ray.y)))) * .16;
  float lit = max(h,hot);
  float alpha = clamp(max(lit,bloom+flare*.8) + min(.13,bloom*.17),0.,.995);
  vec3 gold = mix(vec3(1.,.66,.18),vec3(1.,.988,.94),smoothstep(.24,.76,lit));
  gl_FragColor = vec4(gold * alpha, alpha);
}`

export function createMuseumFoil(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  mask: HTMLImageElement | null,
  cardOrnaments: HTMLImageElement | null,
  surface: 'card' | 'badge',
  style = museumFoilDefaults,
) {
  if (mask && (mask.naturalWidth !== image.naturalWidth || mask.naturalHeight !== image.naturalHeight)) {
    throw new Error('Foil mask must match the artwork pixels')
  }
  const gl = canvas.getContext('webgl', {
    alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false, depth: false, stencil: false, powerPreference: 'low-power',
  })
  if (!gl) throw new Error('WebGL is unavailable')
  const context = gl
  const shaders: WebGLShader[] = []
  const textures: WebGLTexture[] = []
  const program = context.createProgram()
  const buffer = context.createBuffer()
  let disposed = false
  function dispose() {
    if (disposed) return
    disposed = true
    textures.forEach(texture => context.deleteTexture(texture))
    shaders.forEach(shader => context.deleteShader(shader))
    context.deleteBuffer(buffer)
    context.deleteProgram(program)
  }
  function compile(type: number, source: string) {
    const shader = context.createShader(type)
    if (!shader || !program) throw new Error('Cannot allocate foil shaders')
    shaders.push(shader)
    context.shaderSource(shader, source)
    context.compileShader(shader)
    if (!context.getShaderParameter(shader, context.COMPILE_STATUS)) throw new Error('Could not compile badge foil')
    context.attachShader(program, shader)
  }
  function texture(unit: number, source: HTMLImageElement | null) {
    const resource = context.createTexture()
    if (!resource) throw new Error('Cannot allocate foil texture')
    textures.push(resource)
    context.activeTexture(context.TEXTURE0 + unit)
    context.bindTexture(context.TEXTURE_2D, resource)
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE)
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE)
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.LINEAR)
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.LINEAR)
    context.pixelStorei(context.UNPACK_FLIP_Y_WEBGL, true)
    if (source) {
      const max = Math.min(1536, Number(context.getParameter(context.MAX_TEXTURE_SIZE)))
      const scale = Math.min(1, max / Math.max(source.naturalWidth, source.naturalHeight))
      let pixels: TexImageSource = source
      if (scale < 1) {
        const bitmap = document.createElement('canvas')
        bitmap.width = Math.round(source.naturalWidth * scale)
        bitmap.height = Math.round(source.naturalHeight * scale)
        const drawing = bitmap.getContext('2d')
        if (!drawing) throw new Error('Cannot prepare foil texture')
        drawing.drawImage(source, 0, 0, bitmap.width, bitmap.height)
        pixels = bitmap
      }
      context.texImage2D(context.TEXTURE_2D, 0, context.RGBA, context.RGBA, context.UNSIGNED_BYTE, pixels)
    } else context.texImage2D(context.TEXTURE_2D,0,context.RGBA,1,1,0,context.RGBA,context.UNSIGNED_BYTE,new Uint8Array(4))
  }
  try {
    if (!program || !buffer) throw new Error('Cannot allocate foil program')
    compile(context.VERTEX_SHADER, vertexSource)
    compile(context.FRAGMENT_SHADER, fragmentSource)
    context.linkProgram(program)
    if (!context.getProgramParameter(program, context.LINK_STATUS)) throw new Error('Cannot link foil shader')
    shaders.splice(0).forEach(shader => { context.detachShader(program, shader); context.deleteShader(shader) })
    context.useProgram(program)
    context.bindBuffer(context.ARRAY_BUFFER, buffer)
    context.bufferData(context.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),context.STATIC_DRAW)
    const coord = context.getAttribLocation(program, 'aPosition')
    context.enableVertexAttribArray(coord)
    context.vertexAttribPointer(coord,2,context.FLOAT,false,0,0)
    texture(0,image); texture(1,mask); texture(2,cardOrnaments)
    if (context.getError() !== context.NO_ERROR) throw new Error('Cannot load foil texture')
    function uniform(name: string) { return context.getUniformLocation(program, name) }
    const extent = uniform('uExtent'), pixel = uniform('uPixel'), angle = uniform('uPitchYaw')
    context.uniform1i(uniform('uArt'),0)
    context.uniform1i(uniform('uMask'),1)
    context.uniform1i(uniform('uCardMask'),2)
    context.uniform1f(uniform('uCard'),surface==='card'?1:0)
    context.uniform1f(uniform('uMaskPresent'),mask?1:0)
    context.uniform1f(uniform('uStrength'),style.strength)
    context.uniform1f(uniform('uRoughness'),style.roughness)
    context.uniform1f(uniform('uBloomThreshold'),style.bloomThreshold)
    context.uniform1f(uniform('uBloomStrength'),style.bloomStrength)
    context.uniform1f(uniform('uBloomRadius'),style.bloomRadius)
    return {
      render(pose: FoilPose, size: number, height: number) {
        if (disposed || context.isContextLost()) return
        const ceiling = matchMedia('(pointer: coarse)').matches ? 350 : 444
        const resolution = Math.max(1,Math.min(ceiling,Math.round(size * (devicePixelRatio > 1 ? 1.24 : 1))))
        const vertical = Math.max(1,Math.round(resolution * height / size))
        if (canvas.width !== resolution || canvas.height !== vertical) {
          canvas.width = resolution
          canvas.height = vertical
        }
        context.viewport(0,0,resolution,vertical)
        const max = Math.max(image.naturalHeight,image.naturalWidth)
        // The badge canvas lives on the raised square itself, so its stencil remains aligned.
        const w=.92*image.naturalWidth/max, h=.92*image.naturalHeight/max
        context.uniform2f(extent,w,h)
        context.uniform2f(pixel,1/resolution,1/vertical)
        context.uniform2f(angle,pose.pitch*Math.PI/180,pose.yaw*Math.PI/180)
        context.drawArrays(context.TRIANGLE_STRIP,0,4)
      },
      dispose,
    }
  } catch (error) { dispose(); throw error }
}
