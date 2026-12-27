// Batched effects. Each class is a single draw call however much is going on.
import * as THREE from 'three';
import { U } from './shade.ts';

const quad = () => { const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]); return g; };
// both sides: ground markers and beams are built facing whichever way the shader turns them, and would be culled
const PRE: Partial<THREE.ShaderMaterialParameters> = { side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation };

/** Growable per-frame instance list. */
export class Batch {
  geo = quad(); buf: THREE.InstancedInterleavedBuffer; a: Float32Array; n = 0; stride: number; mesh: THREE.Mesh; cap: number;
  constructor(cap: number, layout: [string, number][], mat: THREE.Material, order = 0) {
    this.cap = cap; this.stride = layout.reduce((s, l) => s + l[1], 0); this.a = new Float32Array(cap * this.stride); this.buf = new THREE.InstancedInterleavedBuffer(this.a, this.stride); this.buf.setUsage(THREE.DynamicDrawUsage);
    let o = 0; for (const [k, s] of layout) { this.geo.setAttribute(k, new THREE.InterleavedBufferAttribute(this.buf, s, o)); o += s; }
    this.geo.instanceCount = 0; this.mesh = new THREE.Mesh(this.geo, mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = order;
  }
  begin() { this.n = 0; }
  push(...v: number[]) { if (this.n >= this.cap) return; this.a.set(v, this.n++ * this.stride); }
  end() { this.geo.instanceCount = this.n; this.mesh.visible = this.n > 0; this.buf.clearUpdateRanges(); if (this.n) { this.buf.addUpdateRange(0, this.n * this.stride); this.buf.needsUpdate = true; } }
}

/** Fire, smoke and sparks, simulated on the GPU from birth data. */
export class Particles {
  geo = quad(); a: Float32Array; buf: THREE.InstancedInterleavedBuffer; mesh: THREE.Mesh; i = 0; cap: number; lo = 1e9; hi = -1; density = 1;
  constructor(cap = 9000) {
    this.cap = cap; this.a = new Float32Array(cap * 16).fill(0); for (let i = 0; i < cap; i++) this.a[i * 16 + 7] = 0.001; this.buf = new THREE.InstancedInterleavedBuffer(this.a, 16); this.buf.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('p0', new THREE.InterleavedBufferAttribute(this.buf, 4, 0)); this.geo.setAttribute('p1', new THREE.InterleavedBufferAttribute(this.buf, 4, 4)); this.geo.setAttribute('p2', new THREE.InterleavedBufferAttribute(this.buf, 4, 8)); this.geo.setAttribute('p3', new THREE.InterleavedBufferAttribute(this.buf, 4, 12));
    this.geo.instanceCount = cap;
    this.mesh = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({ ...PRE, uniforms: { uTime: U.uTime, uFog: U.uFog, uLit: U.uLit, uSize: U.uSize, uNoise: U.uNoise },
      vertexShader: `attribute vec4 p0,p1,p2,p3; uniform float uTime,uSize; uniform sampler2D uLit,uFog; varying vec2 q; varying vec4 c; varying float add; varying float vt; varying float sd;
        void main(){ float t=(uTime-p0.w)/p1.w; if(t<0.0||t>=1.0){ gl_Position=vec4(2.0,2.0,2.0,1.0); return; }
          float age=uTime-p0.w; float drag=p2.w; vec3 v=p1.xyz; float k=drag>0.0?(1.0-exp(-drag*age))/drag:age; vec3 w=p0.xyz+v*k; float g=p3.w; w.y+=g*age*age*0.5; if(g<-1.0) w.y=max(w.y,0.06);
          float size=mix(p2.x,p2.y,1.0-(1.0-t)*(1.0-t)); q=position.xy; vt=t; add=p2.z; sd=fract(p0.x*7.3+p0.z*3.1);
          vec4 mv=viewMatrix*vec4(w,1.0); vec2 o=position.xy*size;
          if(p2.z>1.5){ vec3 vv=(viewMatrix*vec4(v*exp(-drag*age)+vec3(0.0,g*age,0.0),0.0)).xyz; vec2 d=normalize(vv.xy+1e-4); o=d*position.y*size*(1.0+length(vv.xy)*0.18)+vec2(-d.y,d.x)*position.x*size*0.3; }
          else { float a=sd*6.28+t*(sd-0.5)*2.0; o=mat2(cos(a),-sin(a),sin(a),cos(a))*o; }
          mv.xy+=o; vec2 uv=w.xz/uSize; vec3 l=texture2D(uLit,uv).rgb; float f=texture2D(uFog,uv).r;
          l*=1.0/(1.0+max(l.r,max(l.g,l.b))); vec3 col=p3.rgb; if(p2.z<0.5) col=col*(vec3(0.34,0.31,0.29)+l*1.3); else if(p2.z<1.5) col*=0.5; c=vec4(col*f,1.0); gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `uniform sampler2D uNoise; varying vec2 q; varying vec4 c; varying float add; varying float vt; varying float sd;
        void main(){ float d=dot(q,q); if(d>1.0) discard; float n=texture2D(uNoise,q*0.16+sd).r; float a;
          if(add<0.5){ a=smoothstep(1.0,0.1,d+(n-0.5)*1.1)*(1.0-vt)*smoothstep(0.0,0.12,vt)*0.55; gl_FragColor=vec4(c.rgb*a,a); }
          else if(add<1.5){ a=smoothstep(1.0,0.0,d+(n-0.5)*1.2*vt)*pow(1.0-vt,1.4); vec3 k=c.rgb*mix(vec3(1.0),vec3(1.0,0.35,0.12),vt); gl_FragColor=vec4(k*a,a*0.55); }
          else { a=(1.0-d)*(1.0-vt*vt); gl_FragColor=vec4(c.rgb*a,0.0); } }` }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 6;
  }
  /** kind: 0 smoke, 1 fire, 2 spark streak */
  add(kind: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number, r: number, g: number, b: number, drag = 1, grav = 0, delay = 0) {
    const i = this.i; this.i = (i + 1) % this.cap; this.a.set([x, y, z, U.uTime.value + delay, vx, vy, vz, life, s0, s1, kind, drag, r, g, b, grav], i * 16); this.lo = Math.min(this.lo, i); this.hi = Math.max(this.hi, i);
  }
  flush() { if (this.hi < 0) return; this.buf.clearUpdateRanges(); this.buf.addUpdateRange(this.lo * 16, (this.hi - this.lo + 1) * 16); this.buf.needsUpdate = true; this.lo = 1e9; this.hi = -1; }
}

/** Glowing streaks: tracers, shells, beams. a -> b, width, colour. */
export const beams = () => new Batch(2500, [['a', 3], ['b', 3], ['w', 1], ['c', 4]], new THREE.ShaderMaterial({ ...PRE, uniforms: { uFog: U.uFog, uSize: U.uSize },
  vertexShader: `attribute vec3 a,b; attribute float w; attribute vec4 c; uniform sampler2D uFog; uniform float uSize; varying vec2 q; varying vec4 vc;
    void main(){ vec4 A=viewMatrix*vec4(a,1.0),B=viewMatrix*vec4(b,1.0); vec2 d=normalize(B.xy-A.xy+vec2(1e-5)); vec4 m=mix(A,B,position.y*0.5+0.5); m.xy+=vec2(-d.y,d.x)*position.x*w+d*position.y*w; q=position.xy; vc=c; vc.rgb*=texture2D(uFog,a.xz/uSize).r; gl_Position=projectionMatrix*m; }`,
  fragmentShader: `varying vec2 q; varying vec4 vc; void main(){ float x=1.0-abs(q.x); float e=smoothstep(1.0,0.8,abs(q.y)); float k=(x*x*x*1.6+x*0.25)*e*mix(0.35,1.0,q.y*0.5+0.5); gl_FragColor=vec4(vc.rgb*k*vc.a,0.0); }` }), 7);

/** Marching dashes for orders and rally points: a -> b, half width, colour, distance already covered. Drawn over everything, fog included. */
export const lines = () => new Batch(1500, [['a', 3], ['b', 3], ['w', 1], ['c', 4], ['o', 1]], new THREE.ShaderMaterial({ ...PRE, depthTest: false, uniforms: { uTime: U.uTime },
  vertexShader: `attribute vec3 a,b; attribute float w,o; attribute vec4 c; varying vec2 q; varying vec4 vc; varying float u;
    void main(){ vec4 A=viewMatrix*vec4(a,1.0),B=viewMatrix*vec4(b,1.0); vec2 d=normalize(B.xy-A.xy+vec2(1e-5)); vec4 m=mix(A,B,position.y*0.5+0.5); m.xy+=vec2(-d.y,d.x)*position.x*w; q=position.xy; vc=c; u=o+distance(a,b)*(position.y*0.5+0.5); gl_Position=projectionMatrix*m; }`,
  fragmentShader: `uniform float uTime; varying vec2 q; varying vec4 vc; varying float u; void main(){ float f=fract(u*1.15-uTime*1.4), k=smoothstep(0.0,0.06,f)*smoothstep(0.68,0.62,f); float e=smoothstep(1.0,0.75,abs(q.x)), in_=smoothstep(0.7,0.5,abs(q.x)); float a=e*(0.28+0.72*k)*vc.a; gl_FragColor=vec4(vc.rgb*in_*(0.3+0.7*k)*vc.a,a*0.9); }` }), 9);

/** Flat ground markers: x,y,z, radius, slope x/z, colour, style (0 ring, 1 disc glow, 2 dashed ring, 3 square footprint, 4 chevrons, 5 selection, 6 waypoint). */
export const marks = () => new Batch(1200, [['m0', 4], ['m1', 2], ['m2', 4], ['m3', 2]], new THREE.ShaderMaterial({ ...PRE, uniforms: { uTime: U.uTime }, depthTest: true, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  vertexShader: `attribute vec4 m0; attribute vec2 m1; attribute vec4 m2; attribute vec2 m3; varying vec2 q; varying vec4 c; varying vec2 s; varying float R; void main(){ q=position.xy*1.15; vec3 p=m0.xyz+vec3(q.x*m0.w,0.0,q.y*m0.w); p.y+=q.x*m0.w*m1.x+q.y*m0.w*m1.y; c=m2; s=m3; R=m0.w; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.0); }`,
  fragmentShader: `uniform float uTime; varying vec2 q; varying vec4 c; varying vec2 s; varying float R; void main(){ float d=length(q), a=0.0, w=clamp(0.09/R,0.012,0.16); float aa=fwidth(d)*1.2;
    if(s.x>4.5){ // solid band with a dark edge, so it reads on any ground
      float h=clamp(0.05/R,0.01,0.2), r=s.x<5.5?0.97:0.8, e=abs(d-r); float band=smoothstep(h+aa,h,e), rim=smoothstep(h*2.1+aa*2.0,h*1.2,e)*0.8, fill=s.x<5.5?smoothstep(r,r*0.35,d)*0.05+smoothstep(r-0.3,r,d)*step(d,r)*0.2:smoothstep(0.42+aa,0.42,d);
      float k=max(band,fill); if(max(k,rim)<0.01) discard; gl_FragColor=vec4(c.rgb*k*c.a,max(k*0.8,rim)*c.a); return; }
    if(s.x<0.5){ a=smoothstep(w+aa,w,abs(d-0.92)); a+=smoothstep(0.92,0.5,d)*0.0+smoothstep(0.3,0.0,abs(d-0.86))*0.13; }
    else if(s.x<1.5) a=smoothstep(1.0,0.0,d)*0.6;
    else if(s.x<2.5) a=smoothstep(w*0.7+aa,w*0.7,abs(d-0.95))*step(0.45,fract(atan(q.y,q.x)*3.8197*max(1.0,floor(R*0.7))+uTime*0.6));
    else if(s.x<3.5){ vec2 b=abs(q); float e=max(b.x,b.y); a=e<1.0?0.22+smoothstep(0.06/R+aa,0.0,1.0-e)*0.8:0.0; vec2 g=abs(fract((q*0.5+0.5)*s.y)-0.5); a+=e<1.0?step(0.46,max(g.x,g.y))*0.25:0.0; }
    else { float t=s.y; float r=1.0-t; a=smoothstep(0.08+aa,0.02,abs(d-r*0.95))*(1.0-t); }
    if(a<0.004) discard; a*=c.a; gl_FragColor=vec4(c.rgb*a,a*0.35); }` }), 2);

/** Health and progress bars. */
export const bars = () => new Batch(1500, [['p', 3], ['s', 3], ['c', 3]], new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false,
  vertexShader: `attribute vec3 p,s,c; varying vec2 q; varying vec3 vc; varying vec2 k; void main(){ q=position.xy*0.5+0.5; vc=c; k=vec2(s.z,s.x); vec4 m=viewMatrix*vec4(p,1.0); m.xy+=position.xy*s.xy; gl_Position=projectionMatrix*m; }`,
  fragmentShader: `varying vec2 q; varying vec3 vc; varying vec2 k; void main(){ vec2 e=min(q,1.0-q); float b=step(0.12,e.y)*step(0.12*0.075/k.y,e.x); float seg=step(0.08,fract(q.x*max(3.0,floor(k.y*7.0)))); vec3 col=q.x<k.x?vc*(0.65+0.35*q.y)*mix(0.45,1.0,seg):vec3(0.03); gl_FragColor=vec4(col*b,mix(0.75,0.95,b)); }` }), 20);

/** Renders additive light pools and permanent scorch marks into map-sized textures. */
export class MapPainter {
  lit: THREE.WebGLRenderTarget; scar: THREE.WebGLRenderTarget; cam: THREE.OrthographicCamera; private ls = new THREE.Scene(); private ss = new THREE.Scene(); lights: Batch; scars: Batch; private fresh = true;
  constructor(size: number) {
    const o = { type: THREE.HalfFloatType, depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter } as const;
    this.lit = new THREE.WebGLRenderTarget(512, 512, o); this.scar = new THREE.WebGLRenderTarget(1024, 1024, { depthBuffer: false });
    this.cam = new THREE.OrthographicCamera(0, size, size, 0, -10, 10);
    const vs = `attribute vec4 l0; attribute vec4 l1; varying vec2 q; varying vec4 c; void main(){ q=position.xy; c=l1; gl_Position=projectionMatrix*viewMatrix*vec4(l0.xy+position.xy*l0.z,0.0,1.0); }`;
    this.lights = new Batch(3000, [['l0', 4], ['l1', 4]], new THREE.ShaderMaterial({ ...PRE, blendDst: THREE.OneFactor, depthTest: false, vertexShader: vs, fragmentShader: `varying vec2 q; varying vec4 c; void main(){ float d=dot(q,q); if(d>1.0) discard; float a=(1.0-d); gl_FragColor=vec4(c.rgb*a*a*c.a,0.0); }` }));
    this.scars = new Batch(600, [['l0', 4], ['l1', 4]], new THREE.ShaderMaterial({ ...PRE, blendDst: THREE.OneFactor, depthTest: false, uniforms: { uNoise: U.uNoise }, vertexShader: vs, fragmentShader: `uniform sampler2D uNoise; varying vec2 q; varying vec4 c; void main(){ float d=dot(q,q)+(texture2D(uNoise,q*0.2+c.xy).r-0.5)*0.9*c.z; if(d>1.0) discard; float a=(1.0-d)*c.a; gl_FragColor=vec4(a,0.0,0.0,0.0); }` }));
    this.ls.add(this.lights.mesh); this.ss.add(this.scars.mesh); U.uLit.value = this.lit.texture; U.uScar.value = this.scar.texture; this.lights.begin(); this.scars.begin();
  }
  light(x: number, z: number, r: number, cr: number, cg: number, cb: number, k = 1) { this.lights.push(x, z, r, 0, cr, cg, cb, k); }
  scorch(x: number, z: number, r: number, k = 0.8, rough = 1) { this.scars.push(x, z, r, 0, x * 0.13, z * 0.17, rough, k); }
  render(gl: THREE.WebGLRenderer) {
    const t = gl.getRenderTarget(), ac = gl.autoClear; gl.setClearColor(0, 0); this.lights.end(); gl.autoClear = true; gl.setRenderTarget(this.lit); gl.render(this.ls, this.cam);
    if (this.scars.n || this.fresh) { gl.autoClear = this.fresh; this.fresh = false; this.scars.end(); gl.setRenderTarget(this.scar); gl.render(this.ss, this.cam); }
    gl.autoClear = ac; gl.setRenderTarget(t); this.lights.begin(); this.scars.begin();
  }
  dispose() { this.lit.dispose(); this.scar.dispose(); }
}
