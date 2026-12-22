import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import * as THREE from 'three'

const VERT = /* glsl */ `
uniform float uTime; uniform float uAmp; uniform vec2 uPointer;
varying vec2 vUv; varying vec3 vNormal;
float height(vec2 p){
  float t = uTime * 0.25;
  float w = sin(p.x*1.3 + t*1.6 + sin(p.y*0.9 + t))*0.34;
  w += sin(p.y*1.9 - t*1.2 + p.x*0.4)*0.20;
  w += sin((p.x+p.y)*2.7 + t*2.0)*0.06;
  float d = distance(p, uPointer*vec2(4.5,2.8));
  w += exp(-d*d*0.8)*0.38;
  return w*uAmp;
}
void main(){
  vUv = uv; vec3 pos = position; float e = 0.03;
  float z = height(pos.xy); pos.z += z;
  float hx = height(pos.xy+vec2(e,0.0)) - height(pos.xy-vec2(e,0.0));
  float hy = height(pos.xy+vec2(0.0,e)) - height(pos.xy-vec2(0.0,e));
  vNormal = normalize(normalMatrix * normalize(vec3(-hx/(2.0*e), -hy/(2.0*e), 1.0)));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}`
const FRAG = /* glsl */ `
uniform vec3 uC0; uniform vec3 uC1; uniform vec3 uC2; uniform vec3 uC3; uniform float uProgress;
varying vec2 vUv; varying vec3 vNormal;
vec3 palette(float t){ t = clamp(t,0.0,1.0)*3.0;
  if(t<1.0) return mix(uC0,uC1,smoothstep(0.0,1.0,t)); if(t<2.0) return mix(uC1,uC2,smoothstep(0.0,1.0,t-1.0)); return mix(uC2,uC3,smoothstep(0.0,1.0,t-2.0)); }
void main(){
  vec2 g = vUv * vec2(150.0, 98.0); vec2 cell = floor(g); vec2 f = fract(g);
  float over = mod(cell.x + cell.y, 2.0);                       // plain weave: warp over, weft over, alternating
  float warp = smoothstep(0.0,0.5,f.x)*smoothstep(1.0,0.5,f.x);   // rounded thread cross-section
  float weft = smoothstep(0.0,0.5,f.y)*smoothstep(1.0,0.5,f.y);
  float thread = mix(weft, warp, over);
  vec3 base = palette(uProgress);
  vec3 weftCol = mix(base, vec3(0.94,0.90,0.80), 0.22);
  vec3 col = mix(weftCol, base, over) * (0.58 + 0.42*thread);
  vec3 n = normalize(vNormal); vec3 L = normalize(vec3(-0.35,0.55,0.75));
  float diff = max(dot(n,L),0.0); float rim = pow(1.0-abs(n.z),2.2);
  col *= 0.5 + 0.8*diff; col += rim*0.10;
  vec2 m = fract(vUv*vec2(11.0,7.2))-0.5; float a = abs(m.x)+abs(m.y);        // woven diamond motif in turmeric thread
  float motif = (1.0-smoothstep(0.17,0.21,a))*0.20 + smoothstep(0.30,0.33,a)*(1.0-smoothstep(0.35,0.38,a))*0.26;
  col = mix(col, vec3(0.85,0.64,0.11)*(0.7+0.5*diff), motif*thread);
  gl_FragColor = vec4(col, 1.0);
}`

function Cloth({ colors, progress, lite }: { colors: string[]; progress: MutableRefObject<number>; lite: boolean }) {
  const mat = useRef<THREE.ShaderMaterial>(null)
  const cur = useRef(0); const pt = useRef(new THREE.Vector2())
  const uniforms = useMemo(() => {
    const c = (i: number) => new THREE.Color(colors[Math.min(i, colors.length - 1)] ?? '#1E2A4A')
    return { uTime: { value: 0 }, uAmp: { value: 1 }, uPointer: { value: new THREE.Vector2() }, uProgress: { value: 0 }, uC0: { value: c(0) }, uC1: { value: c(1) }, uC2: { value: c(2) }, uC3: { value: c(3) } }
  }, [colors])
  useFrame((state, dt) => {
    const u = mat.current!.uniforms; u.uTime.value += Math.min(dt, 0.05)
    cur.current += (progress.current - cur.current) * Math.min(1, dt * 3); u.uProgress.value = cur.current
    if (!lite) { pt.current.lerp(state.pointer, Math.min(1, dt * 4)); u.uPointer.value.copy(pt.current) }
    u.uAmp.value = 0.85 + 0.3 * Math.sin(cur.current * Math.PI)
  })
  const seg: [number, number] = lite ? [70, 44] : [150, 96]
  return (
    <mesh rotation={[-0.42, 0, 0.04]} position={[0, 0.05, 0]}>
      <planeGeometry args={[13, 8.2, seg[0], seg[1]]} />
      <shaderMaterial ref={mat} vertexShader={VERT} fragmentShader={FRAG} uniforms={uniforms} />
    </mesh>
  )
}

/** Procedural woven cloth in WebGL. Pauses when off-screen or the tab is hidden. `progress` (0..1) blends the colour palette. */
export default function FabricScene({ colors, progress, lite }: { colors: string[]; progress: MutableRefObject<number>; lite: boolean }) {
  const wrap = useRef<HTMLDivElement>(null); const [run, setRun] = useState(true)
  useEffect(() => {
    let vis = true; let tab = !document.hidden; const upd = () => setRun(vis && tab)
    const io = new IntersectionObserver(([e]) => { vis = e.isIntersecting; upd() }, { threshold: 0 }); if (wrap.current) io.observe(wrap.current)
    const dv = () => { tab = !document.hidden; upd() }; document.addEventListener('visibilitychange', dv)
    return () => { io.disconnect(); document.removeEventListener('visibilitychange', dv) }
  }, [])
  return (
    <div ref={wrap} className="absolute inset-0" aria-hidden="true">
      <Canvas frameloop={run ? 'always' : 'never'} dpr={lite ? 1 : [1, 1.5]} camera={{ fov: 38, position: [0, 0, 5.2] }} gl={{ antialias: !lite, powerPreference: 'default', alpha: false }}
        onCreated={({ gl }) => { gl.setClearColor('#16130F') }}>
        <Cloth colors={colors} progress={progress} lite={lite} />
      </Canvas>
    </div>
  )
}
