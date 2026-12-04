// Rendu 3D (Three.js) à l'échelle réelle (1 unité = 1 m) : mer de Gerstner jusqu'à l'horizon, ciel, îles,
// bouées, bateaux (monotype côtier et son équipage de quatre, ou IMOCA et son skipper), voiles vivantes, cordages.
import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { D, TAU, clamp, norm } from '../util/math';
import { WV, waveH, SWELL } from '../physics/waves';
import { ISLANDS, shoreR, islandHeight } from '../physics/world';
import type { Game } from '../game/game';
import type { Boat } from '../physics/boat';
import { headAngle, mainAngle } from '../physics/model';

T.ColorManagement.enabled = false;
const f = (v: number) => v.toFixed(5);

import { buildImoca, mainTex, headTex } from './imoca';
import { IMOCA_GEO, type Geo } from './geo';
import { buildCotier, COTIER_GEO } from './cotier';
import { buildUltim, ULTIM_GEO } from './ultim';
import { Crew } from './crew';
import { Rope, braidTex } from './rope';
import { Decor } from './decor';
import { WakeMap, Trail, type WakeSrc } from './wakefx';
import { normalTex, foamTex, shoreTex, SHORE_MIN, SHORE_MAX } from './seatex';
import { cotMainTex, cotHeadTex } from './sails';
import { Skipper, setManLod } from './skipper';
import { raceMark, lineTower, FloatLine, palette } from './marks';

const NU = 20, NV = 32;
/** Nombre de coques dont l'empreinte masque la mer (les plus proches de la caméra). */
const NH = 24;
/** Distances (m) : en deçà, marins en détail ; au-delà de MAN_FAR, plus de marins (moins de 8 pixels de haut). */
const MAN_NEAR = 45, MAN_FAR = 220;
/** Au-delà, l'accastillage (winchs, poulies, filières…) n'est plus dessiné. */
const SMALL_FAR = 110, MID_FAR = 260;
/** Clapot de vent (rendu seulement) : [amplitude, direction x, direction z, nombre d'onde, cambrure]. */
const CHOP: [number, number, number, number, number][] = [[0.15, 0.25, 0.97, 0.42, 0.1], [0.1, -0.5, 0.87, 0.7, 0.09], [0.055, 0.7, 0.7, 1.15, 0.07]];

/** Ligne moyenne d'un profil d'aile (NACA 4 chiffres), normalisée à 1 au creux maximal situé en p. */
function camberLine(u: number, p: number): number {
  return u < p ? (2 * p * u - u * u) / (p * p) : ((1 - 2 * p) + 2 * p * u - u * u) / ((1 - p) * (1 - p));
}


interface Rec {
  yaw: T.Group; roll: T.Group; boomG: T.Group; mast: T.Mesh; keelG: T.Group; foilP: T.Group; foilS: T.Group; ruds: T.Group[];
  mg: T.BufferGeometry; hg: T.BufferGeometry; hmesh: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
  skipper: Skipper | null; navG: T.Group;
  /** Géométrie du bateau ; équipage (monotype côtier) et bout-dehors. */
  geo: Geo; crew: Crew | null; sprit: T.Group | null; cls: string; col: string;
  /** Points d'amure et de tête de la voile d'avant (mis à jour avec la voile), anneau du point d'écoute. */
  tackPt: T.Vector3; headPt: T.Vector3; ring: T.Mesh | null; tillerExt: T.Group; handles: T.Group[]; pedCrank: T.Group;
  car: T.Mesh; tiller: T.Group; winches: { g: T.Group; i: number; sx: number }[];
  /** Cordages en 3D (bateau du joueur). */
  tubes?: { lee: Rope; wind: Rope; main: Rope; stay: Rope; hal: Rope; tack: Rope; light: T.PointLight; lastHead: number; lastMain: number; lastLee: number };
  ropes: T.LineSegments; ropePos: Float32Array; ropeCol: Float32Array; clew: T.Vector3;
  /** Skipper : position sur le pont (x, t), activité et minuterie. */
  sk: { x: number; t: number; mode: 'helm' | 'grind' | 'trim' | 'pedestal'; timer: number; tack: number; walk: number; lastHead: number; lastMain: number; trimT: number; mainT: number; crank: number; yaw: number };
  /** Main qui tient le mou de l'écoute (coordonnées du pont), quand le skipper reprend un bout. */
  tailHand: T.Vector3 | null;
  /** Voiles vivantes : bôme sur ressort amorti, faseyement progressif, creux qui respire. */
  lod?: number;
  /** Hauteur de vol lissée (m). */
  lift?: number;
  sail: { boom: number; boomV: number; luffM: number; luffH: number; breath: number; side: number };
  lb: T.Sprite; name: string; heel: number; used: boolean; sideS?: number; prevS?: number; headId: string;
  /** Trace dans l'eau (carte d'écume) et tenue à la mer : pilonnement, tangage, roulis sur ressorts amortis. */
  trail: Trail; flyP?: number;
  /** Petites pièces (masquées de loin) et celles qu'on a masquées. */
  smalls?: T.Mesh[]; mids?: T.Mesh[]; smallHidden?: T.Mesh[] | null; lodLv?: number; foot: { hl: number; hb: number; um: number; arm: number; amaHb: number }; dyn: { y: number; vy: number; p: number; vp: number; ro: number; vro: number; slam: number } | null; fly: number;
}
interface Drop { x: number; y: number; z: number; vx: number; vy: number; vz: number; a: number; wx?: number; wz?: number }
export interface Look { yaw: number; pitch: number; idle: number }

/**
 * Fusionne les maillages fixes posés directement sur le pont, par matériau et par classe de taille :
 * un IMOCA passe d'une centaine d'appels de dessin à une trentaine. Les pièces animées (`keep`) restent à part.
 */
function mergeStatic(roll: T.Group, keep: Set<T.Object3D>): void {
  const by = new Map<string, { m: T.Material; cls: number; cast: boolean; rec: boolean; list: T.BufferGeometry[]; src: T.Mesh[] }>();
  for (const o of roll.children) {
    const m = o as T.Mesh;
    if (!m.isMesh || keep.has(m) || !m.visible || Array.isArray(m.material) || m.children.length || (m as unknown as T.InstancedMesh).isInstancedMesh) continue;
    m.updateMatrix();
    const g = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(m.matrix);
    if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
    const rad = m.geometry.boundingSphere!.radius * Math.max(m.scale.x, m.scale.y, m.scale.z), cls = rad < 0.45 ? 1 : rad < 1.6 ? 2 : 0;
    const key = m.material.uuid + '|' + cls + '|' + Object.keys(g.attributes).sort().join(',') + '|' + m.castShadow + m.receiveShadow;
    let e = by.get(key); if (!e) by.set(key, e = { m: m.material, cls, cast: m.castShadow, rec: m.receiveShadow, list: [], src: [] });
    e.list.push(g); e.src.push(m);
  }
  for (const e of by.values()) {
    if (e.src.length < 2) continue;
    const geo = mergeGeometries(e.list, false); if (!geo) continue;
    for (const m of e.src) roll.remove(m);
    const mm = new T.Mesh(geo, e.m); mm.castShadow = e.cast; mm.receiveShadow = e.rec; mm.userData.lodCls = e.cls; roll.add(mm);
  }
}

/** Empreinte de coque d'après la géométrie : demi-longueur, demi-largeur au maître-bau et sa position (1 = étrave). */
function footOf(G: Geo): { hl: number; hb: number; um: number; arm: number; amaHb: number } {
  let mx = 0, tm = 0.6;
  for (let t = 0; t <= 1; t += 0.02) { const w = G.HW(t); if (w > mx) { mx = w; tm = t; } }
  return { hl: G.L / 2, hb: mx * 0.96, um: 1 - 2 * tm, arm: G.multiArm ?? 0, amaHb: G.multiArm ? 0.92 : 0 };
}

export class Scene3D {
  private ren: T.WebGLRenderer;
  private scene = new T.Scene();
  private cam = new T.PerspectiveCamera(60, 1, 0.1, 30000);
  private wU: Record<string, T.IUniform>;
  private gN = 64; private gS = 4000;
  private gData: Uint8Array; private gTex: T.DataTexture;
  private marks3: T.Object3D[] = [];
  private markGame: Game['course'] | null = null;
  private towers: T.Group[] = []; private floats = new FloatLine(36);
  private pin3: T.Group; private cb = new T.Group(); private flagM: T.MeshBasicMaterial;
  private ring: T.Mesh<T.RingGeometry, T.MeshBasicMaterial>;
  private line: T.Line<T.BufferGeometry, T.LineDashedMaterial>;
  private boats3 = new Map<number, Rec>();
  private tg = new T.BufferGeometry(); private tP = new Float32Array(6 * 4 * 2 * 3); private tC = new Float32Array(6 * 4 * 2 * 3);
  private mtg = new T.BufferGeometry(); private mtP = new Float32Array(4 * 4 * 2 * 3); private mtC = new Float32Array(4 * 4 * 2 * 3); private mtells: T.LineSegments | null = null;
  private tells: T.LineSegments;
  /** Temps de course (négatif avant le départ), pour l'équipage. */
  private raceT = 0;
  private dotTex: T.CanvasTexture;
  /** Carte d'écume lue par la mer : sillages, vagues d'étrave, écume des coques. */
  private wakeMap = new WakeMap();
  /** Embruns fins (brume) emportés par le vent. */
  private mist!: { g: T.BufferGeometry; pos: Float32Array; age: Float32Array; n: number };
  private mists: Drop[] = [];
  private lastBoats = new Map<number, Boat>();
  private wind = { x: 0, z: 0 };
  private spray: { g: T.BufferGeometry; pos: Float32Array; age: Float32Array; n: number };
  /** Écume posée sur l'eau autour du bateau : immobile dans le monde, elle défile et fait sentir la vitesse. */
  private flecks: { g: T.BufferGeometry; pos: Float32Array; age: Float32Array; n: number };
  private fleckXZ: Float32Array;
  private shake = 0;
  /** Repères de la prochaine marque : colonne de lumière, chevron flottant, flèches de contournement. */
  private beam!: T.Mesh<T.CylinderGeometry, T.ShaderMaterial>;
  private chevron!: T.Mesh;
  private arcArrows: T.Mesh<T.ShapeGeometry, T.MeshBasicMaterial>[] = [];
  private arcKey = '';
  private arcPts: { x: number; z: number; h: number }[] = [];
  private projV = new T.Vector3();
  /** Grains en 3D : nuage noir et rideau de pluie qui traversent le plan d'eau. */
  private grains = new Map<number, { g: T.Group; shaft: T.Mesh<T.CylinderGeometry, T.MeshBasicMaterial>; clouds: T.Sprite[] }>();
  private grainTex: T.CanvasTexture | null = null;
  // ciel, météo, plan d'eau
  private FOG!: T.Color; private skyTop = new T.Color('#2569ad'); private glow = new T.Color(1, 0.88, 0.65);
  // nuit : étoiles, feux de navigation, phares, bouées à éclats
  private night = false; private stars!: T.Points; private foamLum = new T.Color(0.95, 0.97, 1);
  private beams: { g: T.Group; ph: number }[] = [];
  private glowTex: T.Texture | null = null;
  private hemi!: T.HemisphereLight; private amb!: T.AmbientLight;
  private envScene!: T.Scene;
  private clouds: { sp: T.Sprite; op: number }[] = [];
  private islG = new T.Group(); private venueId = ''; private skyId = '';
  private sky = { near: 2500, far: 14000, sun: 0.9, hemi: 0.75, rain: 0 };
  private rain!: T.LineSegments; private rainPos!: Float32Array; private rainAmt = 0;
  private decor!: Decor;
  private arrow!: T.Mesh<T.ShapeGeometry, T.MeshBasicMaterial>;
  private drops: Drop[] = [];
  private gTimer = 0; private camYaw: number | null = null; private lastFov = 0;
  private eul = new T.Euler(); private tmp = new T.Vector3(); private hw = new T.Vector3();
  private A = new T.Vector3(); private B = new T.Vector3(); private C = new T.Vector3(); private P = new T.Vector3(); private Q = new T.Vector3(); private R = new T.Vector3();
  private amp = 1; private rt = 0;
  look: Look = { yaw: 0, pitch: 0, idle: 9 };
  private sun!: T.DirectionalLight; private sunDir!: T.Vector3;
  private shadows = !/Mobi|Android/i.test(navigator.userAgent);
  onBoom: (gybe: boolean) => void = () => {};

  constructor(canvas: HTMLCanvasElement) {
    const scene = this.scene;
    this.ren = new T.WebGLRenderer({ canvas, antialias: true });
    this.ren.outputColorSpace = T.LinearSRGBColorSpace;
    this.ren.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    const FOG = new T.Color('#c6dbe8');
    scene.fog = new T.Fog(FOG, 2500, 14000);
    const sunDir = new T.Vector3(-0.45, 0.42, -0.78).normalize();

    this.FOG = FOG;
    scene.add(new T.Mesh(new T.SphereGeometry(20000, 32, 16), new T.ShaderMaterial({
      side: T.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: this.skyTop }, hor: { value: FOG }, sun: { value: sunDir }, glow: { value: this.glow } },
      vertexShader: 'varying vec3 vP;void main(){vP=normalize(position);vec4 p=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*p;gl_Position.z=gl_Position.w*.99999;}',
      fragmentShader: 'uniform vec3 top,hor,sun,glow;varying vec3 vP;void main(){float h=clamp(vP.y*1.8,0.,1.);vec3 c=mix(hor,top,pow(h,.5));float s=max(dot(vP,sun),0.);c+=glow*(pow(s,900.)*3.+pow(s,10.)*.22);gl_FragColor=vec4(c,1.);}',
    })));
    this.hemi = new T.HemisphereLight('#e4f3ff', '#1d5a7a', 0.75 * Math.PI); scene.add(this.hemi);
    this.amb = new T.AmbientLight('#ffffff', 0.25 * Math.PI); scene.add(this.amb);
    const sl = new T.DirectionalLight('#fff1d6', 0.9 * Math.PI); sl.position.copy(sunDir).multiplyScalar(100); scene.add(sl); scene.add(sl.target);
    this.sun = sl; this.sunDir = sunDir;
    if (this.shadows) {
      this.ren.shadowMap.enabled = true; this.ren.shadowMap.type = T.PCFSoftShadowMap;
      sl.castShadow = true; sl.shadow.mapSize.set(2048, 2048);
      const sc = sl.shadow.camera; sc.left = -28; sc.right = 28; sc.top = 28; sc.bottom = -28; sc.near = 1; sc.far = 220;
      sl.shadow.bias = -0.0004; sl.shadow.normalBias = 0.04;
    }

    {
      const envScene = new T.Scene(); this.envScene = envScene;
      envScene.add(new T.Mesh(new T.SphereGeometry(100, 32, 16), new T.ShaderMaterial({
        side: T.BackSide, uniforms: { top: { value: this.skyTop }, hor: { value: FOG }, sun: { value: sunDir } },
        vertexShader: 'varying vec3 vP;void main(){vP=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
        fragmentShader: 'uniform vec3 top,hor,sun;varying vec3 vP;void main(){float h=clamp(vP.y*1.8,0.,1.);vec3 c=vP.y<0.?vec3(.03,.16,.25):mix(hor,top,pow(h,.5));float s=max(dot(vP,sun),0.);c+=vec3(1.,.9,.7)*(pow(s,300.)*6.+pow(s,8.)*.3);gl_FragColor=vec4(c,1.);}',
      })));
      const pm = new T.PMREMGenerator(this.ren);
      scene.environment = pm.fromScene(envScene, 0.02).texture; pm.dispose();
      scene.environmentIntensity = 0.3; // reflets discrets : la lumière du soleil garde les vraies couleurs
    }
    // nuages
    const cloudTex = (() => {
      const c = document.createElement('canvas'); c.width = 256; c.height = 128; const x = c.getContext('2d')!;
      for (let i = 0; i < 22; i++) {
        const px = 40 + Math.random() * 176, py = 50 + Math.random() * 40, r = 18 + Math.random() * 34, g = x.createRadialGradient(px, py, 0, px, py, r);
        g.addColorStop(0, 'rgba(255,255,255,.75)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 256, 128);
      }
      return new T.CanvasTexture(c);
    })();
    for (let i = 0; i < 30; i++) {
      const sp = new T.Sprite(new T.SpriteMaterial({ map: cloudTex, fog: false, transparent: true, opacity: 0.55 + Math.random() * 0.35, depthWrite: false }));
      const an = Math.random() * TAU, d = 5000 + Math.random() * 11000;
      sp.position.set(Math.cos(an) * d, 600 + Math.random() * 1600, Math.sin(an) * d - 10000);
      const w = 1500 + Math.random() * 2800; sp.scale.set(w, w * 0.32, 1); scene.add(sp);
      this.clouds.push({ sp, op: sp.material.opacity });
    }

    // étoiles (visibles la nuit)
    {
      const N = 2200, pos = new Float32Array(N * 3);
      for (let i = 0; i < N; i++) { const a = Math.random() * TAU, e = Math.asin(Math.random() * 0.98 + 0.02), r = 15000; pos.set([Math.cos(a) * Math.cos(e) * r, Math.sin(e) * r, Math.sin(a) * Math.cos(e) * r], i * 3); }
      const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(pos, 3));
      this.stars = new T.Points(g, new T.PointsMaterial({ color: '#ffffff', size: 1.6, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.9, depthWrite: false }));
      this.stars.visible = false; this.stars.frustumCulled = false; scene.add(this.stars);
    }
    // mer : grille radiale (dense près de la caméra, jusqu'à 12 km)
    const gN = this.gN;
    this.gData = new Uint8Array(gN * gN);
    this.gTex = new T.DataTexture(this.gData, gN, gN, T.RedFormat);
    this.gTex.magFilter = T.LinearFilter; this.gTex.minFilter = T.LinearFilter; this.gTex.needsUpdate = true;
    const waves = WV.map(([A, dx, dz, k, st]) => {
      const Q = st / (k * A), w = Math.sqrt(9.8 * k);
      return `{vec2 d=Rw*vec2(${f(dx)},${f(dz)});float ph=${f(k)}*dot(d,p0)-t*${f(w)};float c=cos(ph),s=sin(ph);P.x+=a*${f(Q * A)}*d.x*c;P.z+=a*${f(Q * A)}*d.y*c;P.y+=a*${f(A)}*s;N.x-=a*${f(k * A)}*d.x*c;N.z-=a*${f(k * A)}*d.y*c;N.y-=a*${f(st)}*s;J-=a*${f(st)}*s;}`;
    }).join('') + CHOP.map(([A, dx, dz, k, st]) => {
      // clapot levé par le vent : court, orienté avec le vent, il s'efface au loin
      const Q = st / (k * A), w = Math.sqrt(9.8 * k);
      return `{vec2 d=Rc*vec2(${f(dx)},${f(dz)});float ph=${f(k)}*dot(d,p0)-t*${f(w)};float c=cos(ph),s=sin(ph);P.x+=ac*${f(Q * A)}*d.x*c;P.z+=ac*${f(Q * A)}*d.y*c;P.y+=ac*${f(A)}*s;N.x-=ac*${f(k * A)}*d.x*c;N.z-=ac*${f(k * A)}*d.y*c;N.y-=ac*${f(st)}*s;J-=ac*${f(st)}*s;}`;
    }).join('');
    this.wU = { rot: { value: new T.Vector2(1, 0) }, chop: { value: 1 }, amp: { value: 1 }, t: { value: 0 }, off: { value: new T.Vector2() }, sun: { value: sunDir }, gT: { value: this.gTex }, gC: { value: new T.Vector2() }, gS: { value: this.gS }, fogC: { value: FOG }, deepC: { value: new T.Vector3(0.02, 0.17, 0.28) }, skyLo: { value: new T.Vector3(0.76, 0.86, 0.92) }, skyHi: { value: new T.Vector3(0.3, 0.53, 0.78) }, wkT: { value: this.wakeMap.tex }, crot: { value: new T.Vector2(1, 0) }, cA: { value: 0 }, nT: { value: normalTex() }, fT: { value: foamTex() }, sT: { value: null as T.Texture | null }, sB: { value: new T.Vector4(0, 0, 1e-6, 1e-6) }, hA: { value: Array.from({ length: NH }, () => new T.Vector4()) }, hB: { value: Array.from({ length: NH }, () => new T.Vector4()) }, hC: { value: Array.from({ length: NH }, () => new T.Vector4()) }, nH: { value: 0 }, wkC: { value: this.wakeMap.center }, wkS: { value: this.wakeMap.span } };
    const water = new T.Mesh(this.radialGrid(150, 256, 12000), new T.ShaderMaterial({
      uniforms: this.wU,
      vertexShader: 'uniform float t,amp,wkS,cA;uniform vec2 off,rot,wkC,crot;uniform sampler2D wkT;varying vec3 vW;varying vec3 vN;varying float vJ;void main(){mat2 Rw=mat2(rot.x,rot.y,-rot.y,rot.x);vec2 p0=position.xz+off;float a=amp*(1.-smoothstep(900.,2600.,length(position.xz)));mat2 Rc=mat2(crot.x,crot.y,-crot.y,crot.x);float ac=cA*(1.-smoothstep(160.,700.,length(position.xz)));vec3 P=vec3(p0.x,0.,p0.y);vec3 N=vec3(0.,1.,0.);float J=1.;' + waves + 'vec2 wq=(P.xz-wkC)/wkS+.5;if(wq.x>0.&&wq.x<1.&&wq.y>0.&&wq.y<1.)P.y+=texture2D(wkT,wq).b*.3;vN=normalize(N);vJ=J;vW=P;gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);}',
      fragmentShader: `uniform vec3 sun,fogC;uniform float t,gS,chop,wkS;uniform vec2 wkC;uniform sampler2D wkT,nT,fT,sT;uniform vec4 sB;uniform vec4 hA[${NH}],hB[${NH}],hC[${NH}];uniform int nH;uniform sampler2D gT;uniform vec2 gC;uniform vec3 deepC,skyLo,skyHi;varying vec3 vW,vN;varying float vJ;
// empreinte d'une coque (al : vers l'avant, la : en travers) : la mer n'y est pas dessinée quand elle monte
// au-dessus du plancher du cockpit (B.x), sinon elle traverserait le pont ; plus bas, la coque la cache déjà
bool hullIn(float al,float la,float hl,float hb,float um,float wsc){float u=al/hl;if(abs(u)>1.||hb<=0.)return false;
float w=u>um?hb*pow(max(0.,1.-pow((u-um)/(1.-um),2.)),.45):hb*(1.-.12*pow((um-u)/(1.+um),2.));if(la<0.)w*=wsc;return abs(la)<w;}
vec2 sl(vec2 uv){return texture2D(nT,uv).xy*2.-1.;}
void main(){
for(int i=0;i<${NH};i++){if(i>=nH)break;vec4 A=hA[i],B=hB[i],C=hC[i];vec2 q=vW.xz-A.xy;if(dot(q,q)>B.y*B.y+C.x*C.x+400.)continue;
float al=dot(q,vec2(A.w,-A.z))-B.x,la=dot(q,A.zw)*C.w;
if(vW.y<B.x)continue;if(hullIn(al,la,B.y,B.z,B.w,C.z))discard;if(C.x>0.&&hullIn(al,la-C.x,B.y*.92,C.y,-.1,1.))discard;}
vec2 p=vW.xz;float d=length(cameraPosition.xz-p);float fd=1.-smoothstep(60.,700.,d);
vec2 uv=(p-gC)/gS+.5;float g=texture2D(gT,uv).r*(1.-smoothstep(1500.,2000.,d));
// petites vagues : trois couches de la carte de pentes qui dérivent dans des sens différents (filtrées, sans grain)
float rough=.55+chop*.35+g*.8;
vec2 s1=sl(p*.019+vec2(t*.009,t*.013)),s2=sl(mat2(.8,.6,-.6,.8)*p*.052+vec2(-t*.021,t*.027)),s3=sl(mat2(.6,-.8,.8,.6)*p*.15+vec2(t*.045,-t*.035));
vec2 sd=(s1*.5+s2*.38+s3*.3*fd)*rough*.32;
vec3 n=normalize(vN+vec3(sd.x,0.,sd.y));
vec2 wq=(p-wkC)/wkS+.5;vec3 wk=vec3(0.);
if(wq.x>0.&&wq.x<1.&&wq.y>0.&&wq.y<1.){float e=1./1024.,ef=smoothstep(0.,.1,min(min(wq.x,wq.y),min(1.-wq.x,1.-wq.y)));wk=texture2D(wkT,wq).rgb*ef;
float bx=texture2D(wkT,wq+vec2(e,0.)).b-texture2D(wkT,wq-vec2(e,0.)).b,bz=texture2D(wkT,wq+vec2(0.,e)).b-texture2D(wkT,wq-vec2(0.,e)).b;
n=normalize(n-vec3(bx,0.,bz)*ef*1.6+vec3(s3.x,0.,s3.y)*wk.g*.35);}
vec3 V=normalize(cameraPosition-vW);float nv=max(dot(n,V),0.);float fr=.02+.98*pow(1.-nv,5.);
vec3 R=reflect(-V,n);float sk=clamp(R.y,0.,1.);vec3 skyc=mix(skyLo,skyHi,pow(sk,.6));
// couleur de l'eau : bleu profond, plus clair et vert dans les crêtes éclairées par transparence
vec3 deep=mix(deepC,deepC*.6,g*.7);
vec2 F=texture2D(fT,p*.11+vec2(t*.01,-t*.012)).rg,F2=texture2D(fT,p*.037-vec2(t*.006,t*.004)).rg;
deep=mix(deep,vec3(.08,.33,.37)*(.4+.6*skyLo.g),wk.g*(.1+.25*F2.g));
float sss=clamp(vW.y*.9+.15,0.,1.)*pow(clamp(dot(V,-sun)*.5+.5,0.,1.),2.);deep+=vec3(.0,.2,.17)*sss*(.5+chop*.25);
vec3 c=mix(deep,skyc,fr*.95);
vec3 H=normalize(sun+V);float nh=max(dot(n,H),0.);c+=vec3(1.,.94,.82)*(pow(nh,700.)*2.2+pow(nh,90.)*.12)*(1.-.6*wk.r);
// écume : moutons sur les crêtes (selon la cambrure et le vent), dentelle d'écume des sillages
float lace=F.r*.65+F2.r*.35,fl=clamp(dot(skyLo,vec3(.4))*1.25,.18,1.);vec3 fc=vec3(.93,.96,.98)*fl;
float cap=smoothstep(.62,.25,vJ)*(.35+g*.9+chop*.15);
float foam=clamp(cap*smoothstep(.3,.85,lace+F2.g*.3),0.,1.);
c=mix(c,fc*(.85+.15*lace),foam*mix(.3,.85,fd));
float w0=1.-wk.r*1.1,wf=clamp(smoothstep(w0-.12,w0+.18,lace*.85+F2.g*.25)*1.15,0.,1.);c=mix(c,fc*(.82+.18*lace),wf*.95);
// hauts-fonds et ressac autour des îles (distance au rivage précalculée)
float sh=${SHORE_MIN.toFixed(1)}+texture2D(sT,(p-sB.xy)*sB.zw).r*${(SHORE_MAX - SHORE_MIN).toFixed(1)};
if(sh<${(SHORE_MAX - 1).toFixed(1)}){float shallow=smoothstep(450.,0.,sh);c=mix(c,mix(vec3(.05,.42,.45),vec3(.35,.75,.7),smoothstep(150.,0.,sh)),shallow*.55*(1.-fr*.6));
float surf=smoothstep(90.,0.,sh)*smoothstep(.3,.8,lace*.7+.35*sin(sh*.15-t*1.5)+.15);c=mix(c,fc,surf*.85);}
c=mix(c,fogC,smoothstep(1500.,11000.,d));gl_FragColor=vec4(c,1.);}`,
    }));
    water.frustumCulled = false; scene.add(water);

    // îles
    scene.add(this.islG);

    // bouée de la ligne, bateau comité, ligne
    this.pin3 = this.mkBuoy('#ffc93c', 1.6); scene.add(this.pin3);
    this.ring = new T.Mesh(new T.RingGeometry(68, 72, 96), new T.MeshBasicMaterial({ color: '#fff', transparent: true, opacity: 0.5, depthWrite: false }));
    this.ring.rotation.x = -Math.PI / 2; this.ring.position.y = 0.6; scene.add(this.ring);
    const cb = this.cb, white = new T.MeshPhongMaterial({ color: '#eef3f6', shininess: 50 });
    const cbh = new T.Mesh(new T.BoxGeometry(5, 2.2, 16), white); cbh.position.y = 0.6; cb.add(cbh);
    const cab = new T.Mesh(new T.BoxGeometry(3.6, 2.4, 5), new T.MeshLambertMaterial({ color: '#8aa4b3' })); cab.position.set(0, 2.8, 1); cb.add(cab);
    const cm = new T.Mesh(new T.CylinderGeometry(0.08, 0.08, 8), white); cm.position.set(0, 6, -3); cb.add(cm);
    this.flagM = new T.MeshBasicMaterial({ color: '#3d7bd9', side: T.DoubleSide });
    const flag = new T.Mesh(new T.PlaneGeometry(2.2, 1.4), this.flagM); flag.position.set(1.1, 9.2, -3); cb.add(flag);
    scene.add(cb);
    this.line = new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(-260, 0.6, 0), new T.Vector3(260, 0.6, 0)]), new T.LineDashedMaterial({ color: '#ffffff', dashSize: 6, gapSize: 5, transparent: true, opacity: 0.85 }));
    this.line.computeLineDistances(); scene.add(this.line);

    this.tg.setAttribute('position', new T.BufferAttribute(this.tP, 3));
    this.tg.setAttribute('color', new T.BufferAttribute(this.tC, 3));
    this.tells = new T.LineSegments(this.tg, new T.LineBasicMaterial({ vertexColors: true })); this.tells.frustumCulled = false;

    this.dotTex = (() => {
      const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d')!, g = x.createRadialGradient(16, 16, 0, 16, 16, 16);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 32, 32);
      return new T.CanvasTexture(c);
    })();
    this.mist = this.pts(700, [1.6, 7, 120], 2.6, 0.2);
    this.flecks = this.pts(700, [0.9, 0, 40], 4, 0.6);
    this.fleckXZ = new Float32Array(700 * 2).fill(1e9);
    this.spray = this.pts(1800, [0.4, 0.9, 30], 1.6, 0.85);

    {
      const sh = new T.Shape(); sh.moveTo(0, -7); sh.lineTo(4.5, -1); sh.lineTo(1.6, -1); sh.lineTo(1.6, 6); sh.lineTo(-1.6, 6); sh.lineTo(-1.6, -1); sh.lineTo(-4.5, -1); sh.closePath();
      const ag = new T.ShapeGeometry(sh); ag.rotateX(Math.PI / 2); // pointe vers -z (l'avant)
      this.arrow = new T.Mesh(ag, new T.MeshBasicMaterial({ color: '#50ff96', transparent: true, opacity: 0.55, depthWrite: false, fog: false, side: T.DoubleSide }));
      this.arrow.renderOrder = 5; scene.add(this.arrow);
    }
    // colonne de lumière qui pulse au-dessus de la prochaine marque
    this.beam = new T.Mesh(new T.CylinderGeometry(5, 5, 140, 24, 1, true), new T.ShaderMaterial({
      transparent: true, depthWrite: false, blending: T.NormalBlending, side: T.DoubleSide, fog: false,
      uniforms: { t: { value: 0 }, col: { value: new T.Color('#ff5a0a') } },
      vertexShader: 'varying vec2 vU;void main(){vU=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: 'uniform float t;uniform vec3 col;varying vec2 vU;void main(){float a=pow(1.-vU.y,1.3)*(.6+.2*sin(t*3.))+.3*smoothstep(.02,0.,abs(fract(vU.y*4.-t*.6)-.5)-.45)*(1.-vU.y);gl_FragColor=vec4(mix(col,vec3(1.,.85,.5),.25),clamp(a*.85,0.,.85));}',
    }));
    this.beam.position.y = 70; this.beam.renderOrder = 6; scene.add(this.beam);
    this.chevron = new T.Mesh(new T.ConeGeometry(2.4, 5, 4), new T.MeshBasicMaterial({ color: '#ff7a2a', fog: false }));
    this.chevron.rotation.x = Math.PI; scene.add(this.chevron);
    {
      const sh = new T.Shape(); sh.moveTo(0, -3); sh.lineTo(3, 0.5); sh.lineTo(1.6, 0.5); sh.lineTo(0, -1.2); sh.lineTo(-1.6, 0.5); sh.lineTo(-3, 0.5); sh.closePath();
      const ag = new T.ShapeGeometry(sh); ag.rotateX(Math.PI / 2);
      for (let i = 0; i < 12; i++) {
        const m = new T.Mesh(ag, new T.MeshBasicMaterial({ color: '#ffd23f', transparent: true, opacity: 0.8, depthWrite: false, side: T.DoubleSide, fog: false }));
        m.renderOrder = 5; scene.add(m); this.arcArrows.push(m);
      }
    }
    // décor vivant (îles habitées, spectateurs, faune…) ; les dauphins font des gerbes
    this.decor = new Decor(scene, (x, y, z, n, up = 0) => {
      const near = Math.hypot(x - this.cam.position.x, z - this.cam.position.z) < 1200;
      if (!near) return;
      for (let i = 0; i < n && this.drops.length < 1800; i++) {
        const a = Math.random() * TAU, sp = (1 + Math.random() * 2) * (up > 5 ? 0.35 : 1);
        this.drops.push({ x, y, z, vx: Math.cos(a) * sp, vy: 2 + Math.random() * 3 + up * (0.6 + Math.random() * 0.5), vz: Math.sin(a) * sp, a: 0, wx: this.wind.x, wz: this.wind.z });
        if (up > 3 && i % 3 === 0 && this.mists.length < 690) this.mists.push({ x, y: y + Math.random() * up * 0.5, z, vx: 0, vy: up * 0.4, vz: 0, a: 0, wx: this.wind.x, wz: this.wind.z });
      }
   }, (x, z) => this.wh(x, z));
    {
      const N = 1500; this.rainPos = new Float32Array(N * 6);
      for (let i = 0; i < N; i++) { const x = (Math.random() - 0.5) * 120, y = Math.random() * 60, z = (Math.random() - 0.5) * 120; this.rainPos.set([x, y, z, x, y - 1.2, z], i * 6); }
      const rg = new T.BufferGeometry(); rg.setAttribute('position', new T.BufferAttribute(this.rainPos, 3));
      this.rain = new T.LineSegments(rg, new T.LineBasicMaterial({ color: '#c9d6df', transparent: true, opacity: 0.45, fog: false }));
      this.rain.frustumCulled = false; this.rain.visible = false; scene.add(this.rain);
    }
    let drag: { x: number; y: number } | null = null;
    canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY }; try { canvas.setPointerCapture(e.pointerId); } catch { /* */ } });
    canvas.addEventListener('pointermove', e => {
      if (!drag) return;
      this.look.yaw = clamp(this.look.yaw - (e.clientX - drag.x) * 0.006, -3, 3);
      this.look.pitch = clamp(this.look.pitch - (e.clientY - drag.y) * 0.004, -0.6, 0.7);
      drag = { x: e.clientX, y: e.clientY }; this.look.idle = 0;
    });
    const endDrag = () => { drag = null; };
    canvas.addEventListener('pointerup', endDrag); canvas.addEventListener('pointercancel', endDrag);
  }

  private radialGrid(rings: number, segs: number, R: number): T.BufferGeometry {
    const pos: number[] = [], idx: number[] = [];
    pos.push(0, 0, 0);
    for (let i = 1; i <= rings; i++) {
      const r = R * Math.pow(i / rings, 2.3);
      for (let j = 0; j < segs; j++) { const a = j / segs * TAU; pos.push(Math.cos(a) * r, 0, Math.sin(a) * r); }
    }
    for (let j = 0; j < segs; j++) idx.push(0, 1 + (j + 1) % segs, 1 + j);
    for (let i = 1; i < rings; i++) for (let j = 0; j < segs; j++) {
      const a = 1 + (i - 1) * segs + j, b = 1 + (i - 1) * segs + (j + 1) % segs, c = a + segs, d = b + segs;
      idx.push(a, b, c, b, d, c);
    }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    return g;
  }

  private mkIsland(isl: (typeof ISLANDS)[number]): T.Group {
    const grp = new T.Group(), RN = 14, SN = 72, pos: number[] = [], col: number[] = [], idx: number[] = [];
    const sand = new T.Color('#e3d6ae'), green = new T.Color('#5f8456'), dark = new T.Color('#46653f'), rock = new T.Color('#8f877a');
    for (let i = 0; i <= RN; i++) {
      const rho = 1.08 - i / RN * 1.08; // de la plage (1.08) au sommet (0)
      for (let j = 0; j < SN; j++) {
        const th = j / SN * TAU, R = shoreR(isl, th) * rho;
        const y = islandHeight(isl, th, rho);
        pos.push(isl.x + Math.cos(th) * R, y, isl.y + Math.sin(th) * R);
        const c = y < 4 ? sand : y > isl.h * 1.45 || (rho > 0.9 && y > 12) ? rock : (j + i) % 3 ? green : dark;
        col.push(c.r, c.g, c.b);
      }
    }
    for (let i = 0; i < RN; i++) for (let j = 0; j < SN; j++) {
      const a = i * SN + j, b = i * SN + (j + 1) % SN, c = a + SN, d = b + SN;
      idx.push(a, c, b, b, c, d);
    }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new T.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
    grp.add(new T.Mesh(g, new T.MeshLambertMaterial({ vertexColors: true })));
    if (isl.lighthouse) {
      const th = 0.6, R = shoreR(isl, th) * 0.75, x = isl.x + Math.cos(th) * R, z = isl.y + Math.sin(th) * R, y0 = islandHeight(isl, th, 0.75) - 1;
      const ph = new T.Mesh(new T.CylinderGeometry(3, 4.2, 30, 12), new T.MeshLambertMaterial({ color: '#f2f2f2' })); ph.position.set(x, y0 + 15, z); grp.add(ph);
      const tp = new T.Mesh(new T.CylinderGeometry(3.3, 3.3, 6, 12), new T.MeshLambertMaterial({ color: '#c8371e' })); tp.position.set(x, y0 + 33, z); grp.add(tp);
      // la nuit : lanterne et deux faisceaux qui balaient l'horizon
      const bg = new T.Group(); bg.position.set(x, y0 + 37, z); bg.visible = this.night; grp.add(bg);
      const lamp = this.glowSprite('#fff4c8', 0.05); bg.add(lamp);
      const cone = new T.ConeGeometry(260, 4200, 24, 1, true); cone.translate(0, -2100, 0); cone.rotateZ(Math.PI / 2);
      const beamM = new T.MeshBasicMaterial({ color: '#fff2c0', transparent: true, opacity: 0.07, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, fog: false });
      for (const r of [0, Math.PI]) { const m = new T.Mesh(cone, beamM); m.rotation.y = r; bg.add(m); }
      this.beams.push({ g: bg, ph: isl.seed });
    }
    return grp;
  }

  /** Halo lumineux (feu de navigation, lanterne) : taille fixe à l'écran. */
  private glowSprite(col: string, size: number): T.Sprite {
    if (!this.glowTex) {
      const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d')!, g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.2, 'rgba(255,255,255,.8)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64);
      this.glowTex = new T.CanvasTexture(c);
    }
    const sp = new T.Sprite(new T.SpriteMaterial({ map: this.glowTex, color: col, transparent: true, blending: T.AdditiveBlending, depthWrite: false, sizeAttenuation: false, fog: false }));
    sp.scale.set(size, size, 1); sp.renderOrder = 9; return sp;
  }

  private label(text: string, bg: string): T.Sprite {
    const c = document.createElement('canvas'); c.width = 512; c.height = 64; const x = c.getContext('2d')!;
    x.font = '700 34px Barlow, sans-serif'; const w = Math.min(500, x.measureText(text).width + 28);
    x.fillStyle = bg; x.beginPath(); if (x.roundRect) x.roundRect(256 - w / 2, 8, w, 48, 24); else x.rect(256 - w / 2, 8, w, 48); x.fill();
    x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, 256, 33);
    const sp = new T.Sprite(new T.SpriteMaterial({ map: new T.CanvasTexture(c), sizeAttenuation: false, depthTest: false, transparent: true, fog: false }));
    sp.scale.set(0.32, 0.04, 1); sp.renderOrder = 10; return sp;
  }

  private mkBuoy(col: string, s = 1, txt?: string): T.Group {
    const g = new T.Group(), m = new T.MeshPhongMaterial({ color: col, shininess: 40 });
    const c = new T.Mesh(new T.CylinderGeometry(1.1 * s, 1.3 * s, 3 * s, 20), m); c.position.y = 1 * s; g.add(c);
    const tp = new T.Mesh(new T.SphereGeometry(1.1 * s, 18, 9), m); tp.position.y = 2.5 * s; g.add(tp);
    { const fl = this.glowSprite('#ffe27a', 0.035); fl.position.y = (txt ? 9 : 3.4) * s; fl.visible = false; g.add(fl); g.userData.flash = fl; }
    if (txt) {
      const pole = new T.Mesh(new T.CylinderGeometry(0.06 * s, 0.08 * s, 6 * s, 8), new T.MeshStandardMaterial({ color: '#e9eef2', roughness: 0.4 })); pole.position.y = 5.5 * s; g.add(pole);
      const fl = new T.Mesh(new T.PlaneGeometry(1.8 * s, 1.1 * s), new T.MeshBasicMaterial({ color: col, side: T.DoubleSide })); fl.position.set(0.95 * s, 7.8 * s, 0); g.add(fl);
      g.userData.flag = fl;
      const sp = this.label(txt, 'rgba(255,106,31,.9)'); sp.position.y = 12 * s; sp.scale.set(0.2, 0.025, 1); g.add(sp);
    }
    return g;
  }

  private setCourse(c: Game['course']): void {
    if (this.markGame === c) return;
    for (const m of this.marks3) this.scene.remove(m);
    this.marks3 = c.marks.map(m => {
      const side = m.side === 'port' ? 'à bâbord' : 'à tribord';
      let o: T.Object3D;
      const [col, col2] = palette(c.id), num = String(c.marks.indexOf(m) + 1);
      if (m.island != null) {
        // île : une grande bouée de dégagement au large de la pointe, à contourner avec l'île
        const isl = ISLANDS[m.island], w = m.wp[1], th = Math.atan2(w.y - m.y, w.x - m.x), r0 = shoreR(isl, th);
        const d = Math.hypot(w.x - m.x, w.y - m.y), k = (r0 + (d - r0) * 0.45) / d;
        o = raceMark(col, col2, num); o.scale.setScalar(1.8); o.position.set(m.x + (w.x - m.x) * k, 0, m.y + (w.y - m.y) * k);
        const sp = this.label(m.name + ' · ' + side, 'rgba(255,106,31,.9)'); sp.position.y = 9; sp.scale.set(0.2, 0.025, 1); o.add(sp);
      } else {
        o = raceMark(col, col2, num); o.scale.setScalar(1.2); o.position.set(m.x, 0, m.y);
        const sp = this.label(m.name + ' · ' + side, 'rgba(255,106,31,.9)'); sp.position.y = 11; sp.scale.set(0.2, 0.025, 1); o.add(sp);
      }
      { const fl = this.glowSprite('#ffe27a', 0.035); fl.position.y = 9; fl.visible = false; o.add(fl); o.userData.flash = fl; }
      this.scene.add(o); return o;
    });
    this.pin3.position.set(c.pin.x, 0, c.pin.y); this.cb.position.set(c.cmte.x + 4, 0, c.cmte.y);
    // tours DÉPART / ARRIVÉE et ligne de flotteurs aux couleurs du parcours
    for (const t of this.towers) this.scene.remove(t);
    const [col] = palette(c.id);
    this.towers = [lineTower(col), lineTower(col)]; for (const t of this.towers) t.scale.setScalar(1.6);
    this.towers[0].position.set(c.pin.x - 14, 0, c.pin.y); this.towers[1].position.set(c.cmte.x + 26, 0, c.cmte.y);
    for (const t of this.towers) this.scene.add(t);
    this.floats.set({ x: c.pin.x + 6, y: c.pin.y }, { x: c.cmte.x - 6, y: c.cmte.y }, col);
    if (!this.floats.mesh.parent) this.scene.add(this.floats.mesh);
    this.markGame = c;
  }

  // ---------- IMOCA ----------
  private grid(): T.BufferGeometry {
    const g = new T.BufferGeometry(), p = new Float32Array((NU + 1) * (NV + 1) * 3), uv: number[] = [], idx: number[] = [];
    for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) uv.push(i / NU, j / NV);
    for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const a = j * (NU + 1) + i, b = a + 1, c = a + NU + 1, d = c + 1; idx.push(a, b, c, b, d, c); }
    g.setAttribute('position', new T.BufferAttribute(p, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    return g;
  }
  private headTexs = new Map<string, T.CanvasTexture>();
  private headMap(id: string, col: string, cot = false): T.CanvasTexture {
    const k = id + col + cot; let t = this.headTexs.get(k);
    if (!t) { t = cot ? cotHeadTex(id, col) : headTex(id, col); this.headTexs.set(k, t); }
    return t;
  }

  private mkBoat(b: Boat, num: string): Rec {
    const yaw = new T.Group(), roll = new T.Group(); yaw.add(roll);
    const cot = b.cls.id === 'cotier', ult = b.cls.id === 'ultim', geo = cot ? COTIER_GEO : ult ? ULTIM_GEO : IMOCA_GEO;
    const parts = cot ? buildCotier(roll, b.col, b.name, num) : ult ? buildUltim(roll, b.col, b.name, num) : buildImoca(roll, b.col, b.name, num);
    const mg = this.grid(), main = new T.Mesh(mg, new T.MeshStandardMaterial({ map: cot ? cotMainTex(num, b.col, b.name) : mainTex(num, b.col, b.name), side: T.DoubleSide, roughness: 0.55, metalness: 0.05 }));
    main.castShadow = true; parts.boomG.add(main);
    const hg = this.grid(), hmesh = new T.Mesh(hg, new T.MeshStandardMaterial({ map: this.headMap(b.cls.heads[0].id, b.col, cot), side: T.DoubleSide, roughness: 0.6, transparent: true, opacity: 0.97, alphaTest: 0.02 }));
    hmesh.castShadow = true; roll.add(hmesh);
    // feux de navigation (la nuit) : tricolore en tête de mât, rouge à bâbord, vert à tribord, blanc arrière
    const navG = new T.Group(); navG.visible = false; roll.add(navG);
    { const G = geo, top = G.DECK + G.mastTop + 0.2;
      const tri = [['#ff3b30', -0.15, top, G.MAST_Z - 0.1], ['#33ff77', 0.15, top, G.MAST_Z - 0.1], ['#ffffff', 0, top + 0.05, G.MAST_Z + 0.2]] as const;
      for (const [c, x, y, z] of tri) { const sp = this.glowSprite(c, 0.022); sp.position.set(x, y, z); navG.add(sp); }
      for (const [c, sx] of [['#ff3b30', -1], ['#33ff77', 1]] as const) { const sp = this.glowSprite(c, 0.03); sp.position.set(sx * G.HW(0.04) * 0.9, G.deckY(0.04, 0.9) + 0.7, G.HZ(0.04)); navG.add(sp); }
      const st = this.glowSprite('#ffffff', 0.028); st.position.set(0, G.deckY(0.99, 0) + 0.7, G.HZ(0.995)); navG.add(st); }
    // skipper articulé (IMOCA) ou équipage de quatre (monotype côtier)
    const skipper = cot ? null : new Skipper(b.col); if (skipper) roll.add(skipper.root);
    const crew = cot ? new Crew(roll, b.col) : null;
    const lb = this.label(b.name, 'rgba(4,30,50,.6)'); lb.position.y = geo.DECK + geo.mastTop + 3.5; yaw.add(lb);
    // anneau inox au point d'écoute (où s'attachent les écoutes)
    const ring = cot ? new T.Mesh(new T.TorusGeometry(0.035, 0.011, 6, 12), new T.MeshStandardMaterial({ color: '#c9ced3', roughness: 0.25, metalness: 0.9 })) : null;
    if (ring) roll.add(ring);
    // pièces fixes du pont fusionnées par matériau (et par taille, pour pouvoir masquer les petites de loin)
    { const keep = new Set<T.Object3D>([hmesh, navG]); if (ring) keep.add(ring); if (skipper) keep.add(skipper.root); if (crew) for (const m of crew.men) keep.add(m.sk.root);
      const walk = (v: unknown, d: number) => { if (v instanceof T.Object3D) keep.add(v); else if (Array.isArray(v)) v.forEach(x => walk(x, d)); else if (v && typeof v === 'object' && d < 2) Object.values(v).forEach(x => walk(x, d + 1)); };
      walk(parts, 0); mergeStatic(roll, keep); }
    this.scene.add(yaw);
    // cordages : écoutes, grand-écoute, tours sur les winchs (mis à jour à chaque image)
    const RN = 400, ropePos = new Float32Array(RN * 6), ropeCol = new Float32Array(RN * 6);
    const rg = new T.BufferGeometry(); rg.setAttribute('position', new T.BufferAttribute(ropePos, 3)); rg.setAttribute('color', new T.BufferAttribute(ropeCol, 3));
    const ropes = new T.LineSegments(rg, new T.LineBasicMaterial({ vertexColors: true })); ropes.frustumCulled = false; roll.add(ropes);
    return { yaw, roll, boomG: parts.boomG, mast: parts.mast, keelG: parts.keelG, foilP: parts.foilP, foilS: parts.foilS, ruds: parts.ruds, mg, hg, hmesh, skipper, tillerExt: parts.tillerExt, handles: parts.handles, pedCrank: parts.pedCrank, navG, geo, crew, cls: b.cls.id, col: b.col, tackPt: new T.Vector3(), headPt: new T.Vector3(), ring, sprit: 'sprit' in parts ? (parts as { sprit: T.Group }).sprit : null, tailHand: null, sail: { boom: 0, boomV: 0, luffM: 0, luffH: 0, breath: 1, side: 1 }, lb, name: b.name, heel: 0, used: true, headId: '', trail: new Trail(), dyn: null, fly: 0, foot: footOf(geo),
      car: parts.car, tiller: parts.tiller, winches: parts.winches, ropes, ropePos, ropeCol, clew: new T.Vector3(), sk: { x: -(geo.sk?.helmX ?? 1.55), t: geo.sk?.helmT ?? 0.905, mode: 'helm', timer: 0, tack: 0, walk: 0, lastHead: -1, lastMain: -1, trimT: 0, mainT: 0, crank: 0, yaw: 0 } };
  }

  /** Grand-voile : guindant le long du mât, bordure sur la bôme, rond de chute et tête carrée. */
  private setMain(g: T.BufferGeometry, G: Geo, side: number, h: number, camber: number, luff: number, tm: number, aws: number): void {
    const p = (g.attributes.position as T.BufferAttribute).array as Float32Array; let k = 0;
    const flut = 0.02 + Math.min(0.05, aws * 0.0015) + luff * 0.32, speed = 14 + aws * 0.4 + luff * 10;
    for (let j = 0; j <= NV; j++) {
      const v = j / NV, ch = G.mainFoot * (1 - v) + G.mainTop * v + G.mainFoot * 0.16 * Math.sin(Math.PI * Math.pow(v, 0.8)) * (1 - v * 0.3);
      const twist = 0.22 * v * v;
      const batten = 0.35 + 0.65 * Math.abs(Math.sin(Math.PI * v * 9)); // les lattes raidissent la toile
      for (let i = 0; i <= NU; i++) {
        const u = i / NU, bulge = camberLine(u, 0.45 - 0.06 * v) * (1 - 0.15 * u * u);
        let x = side * camber * ch * 0.14 * bulge * (1 - v * 0.2) * (0.85 + 0.3 * Math.sin(Math.PI * Math.min(1, v * 1.3))) + side * u * ch * twist;
        // ondulation qui court du guindant vers la chute, plus forte sur la chute
        x += Math.sin(tm * speed - u * 7 + v * 4) * flut * Math.pow(u, 1.6) * batten + Math.sin(tm * speed * 1.7 - u * 13) * flut * 0.3 * Math.pow(u, 3);
        // entre deux lattes, la chute se creuse un peu (festons) ; les lattes, elles, restent droites
        x += side * camber * ch * 0.035 * Math.pow(u, 3) * Math.pow(Math.sin(Math.PI * (v + 0.02) * 5), 2) * (v < 0.82 ? 1 : 0.3);
        p[k++] = x; p[k++] = v * h + 0.05; p[k++] = u * ch - 0.1 * Math.sin(Math.PI * v) ;
      }
    }
    g.attributes.position.needsUpdate = true; g.computeVertexNormals(); g.computeBoundingSphere();
  }

  /**
   * Voile d'avant : surface construite comme une vraie voile. Pour chaque hauteur, une corde du guindant à la
   * chute, creusée selon un profil d'aile (creux maximal vers l'avant), avec vrillage vers le haut, flèche du
   * guindant (étai qui « tombe » sous le vent), rond de bordure et chute creuse ou ronde. Chaque voile a sa forme.
   */
  private setHead(r: Rec, b: Boat, side: number, delta: number, pow: number, luff: number, tm: number): void {
    const s = b.cls.heads[b.head], id = s.id, g0 = r.geo, G = g0.sails[id] ?? Object.values(g0.sails)[0];
    const { A, B, C, P, Q, R } = this;
    A.set(0, g0.deckY(0, 0) + 0.25, g0.HZ(0) + G.tz); B.set(0, g0.DECK + G.head, g0.MAST_Z - g0.headFwd);
    // point d'écoute : s'éloigne sous le vent avec l'angle d'écoute ; affalée (pow→0) : roulée sur l'étai
    const dRad = delta * D, len = G.foot * (0.12 + 0.88 * pow);
    C.set(side * Math.sin(dRad) * len * G.out, A.y + G.clewH, A.z + Math.cos(dRad) * len);
    const p = (r.hg.attributes.position as T.BufferAttribute).array as Float32Array; let k = 0;
    const cam = G.camber * (1 - 0.75 * luff) * (0.6 + 0.4 * pow), amp = 0.012 + luff * 0.26;
    for (let j = 0; j <= NV; j++) {
      const v = j / NV;
      // guindant (avec flèche) et chute (vrillée, ronde ou creuse) à cette hauteur
      P.lerpVectors(A, B, v);
      const sag = G.sag * Math.sin(Math.PI * v);
      P.x += side * sag * (1 - luff * 0.5); P.z -= G.luffFwd * Math.sin(Math.PI * v);
      Q.lerpVectors(C, B, Math.pow(v, G.leechPow));
      const tw = G.twist * Math.pow(v, 1.4) * (1 + luff);
      const qx = Q.x - P.x, qz = Q.z - P.z, ct = Math.cos(tw * side), st = Math.sin(tw * side);
      Q.x = P.x + qx * ct + qz * st; Q.z = P.z - qx * st + qz * ct; // la chute s'ouvre vers le haut
      const chord = Math.hypot(Q.x - P.x, Q.z - P.z, Q.y - P.y) || 1;
      // normale à la corde dans le plan horizontal, orientée sous le vent
      let nx = Q.z - P.z, nz = -(Q.x - P.x); const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl; if (nx * side < 0) { nx = -nx; nz = -nz; }
      const depth = chord * cam * (0.75 + 0.5 * Math.sin(Math.PI * Math.min(1, v * 1.15))) * (1 - 0.35 * v * v), draft = G.draft + 0.06 * v;
      for (let i = 0; i <= NU; i++) {
        const u = i / NU; R.lerpVectors(P, Q, u);
        let y = depth * camberLine(u, draft);
        y += G.leech * chord * Math.sin(Math.PI * v) * Math.pow(u, 6); // rond (ou creux) de chute
        const fx = Math.sin(tm * (18 + luff * 10) - u * 8 + v * 5) * amp * (0.25 + u) * (1 - v * 0.6);
        const curl = luff * 0.45 * Math.sin(Math.PI * v) * Math.pow(1 - u, 3); // le guindant se creuse quand ça faseye
        R.x += nx * (y + fx) - side * curl; R.z += nz * (y + fx);
        R.y -= G.footRound * Math.sin(Math.PI * u) * Math.pow(1 - v, 8); // rond de bordure
        p[k++] = R.x; p[k++] = R.y; p[k++] = R.z;
      }
    }
    r.hg.attributes.position.needsUpdate = true; r.hg.computeVertexNormals(); r.hg.computeBoundingSphere();
    r.clew.copy(C); r.tackPt.copy(A); r.headPt.copy(B);
    if (r.headId !== id) { r.hmesh.material.map = this.headMap(id, b.col, r.cls === 'cotier'); r.hmesh.material.needsUpdate = true; r.headId = id; }
  }

  /**
   * Penons : trois paires au guindant du foc (rouge au vent, vert sous le vent), quatre penons de chute au bout des
   * lattes de la grand-voile. Bien réglé, ils filent à l'horizontale le long de la voile ; mal réglé, ils décrochent
   * (se lèvent, tournent, battent).
   */
  private setTells(r: Rec, b: Boat, side: number, tm: number): void {
    if (this.tells.parent !== r.roll) r.roll.add(this.tells);
    if (!this.mtells) {
      this.mtg.setAttribute('position', new T.BufferAttribute(this.mtP, 3)); this.mtg.setAttribute('color', new T.BufferAttribute(this.mtC, 3));
      this.mtells = new T.LineSegments(this.mtg, new T.LineBasicMaterial({ vertexColors: true })); this.mtells.frustumCulled = false;
    }
    if (this.mtells.parent !== r.boomG) r.boomG.add(this.mtells);
    const SEG = 4, LEN = 0.17;
    const d = b.headSheet - b.ideal.headSheet, p = (r.hg.attributes.position as T.BufferAttribute).array as Float32Array, tP = this.tP, tC = this.tC; let q = 0;
    const streamer = (P: Float32Array, C: Float32Array, q0: number, x: number, y: number, z: number, dx: number, dy: number, dz: number, nx: number, nz: number, stall: number, lift: number, ph: number, col: number[]) => {
      let qq = q0;
      for (let s = 0; s < SEG; s++) {
        const k = (s + 1) / SEG, amp = (0.008 + stall * 0.05) * k;
        const wob = Math.sin(ph + s * 1.9) * amp, wob2 = Math.cos(ph * 1.3 + s * 1.1) * amp;
        // bien réglé : le long de la corde ; décroché : il se relève et part vers l'avant/le haut
        const fx = dx * (1 - stall * 0.8) + nx * stall * 0.4, fy = dy * (1 - stall) + lift * stall, fz = dz * (1 - stall * 0.8) + nz * stall * 0.4;
        const L = LEN / SEG, nxp = x + fx * L + nx * wob, nyp = y + fy * L - 0.004 * (1 - stall) + wob2, nzp = z + fz * L + nz * wob;
        P[qq] = x; P[qq + 1] = y; P[qq + 2] = z; P[qq + 3] = nxp; P[qq + 4] = nyp; P[qq + 5] = nzp; C.set(col, qq); C.set(col, qq + 3); qq += 6;
        x = nxp; y = nyp; z = nzp;
      }
      return qq;
    };
    // foc : guindant
    for (const v of [0.25, 0.5, 0.72]) for (const w of [-1, 1]) {
      const j = Math.round(v * NV), o = (j * (NU + 1) + 1) * 3, o2 = o + 3;
      let dx = p[o2] - p[o], dy = p[o2 + 1] - p[o + 1], dz = p[o2 + 2] - p[o + 2]; const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
      let nx = dz, nz = -dx; const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl; if (nx * side < 0) { nx = -nx; nz = -nz; }
      const st = w < 0 ? (d > 0.06 || b.knock > 0 ? 1 : clamp((d - 0.02) / 0.04, 0, 1)) : clamp((-d - 0.03) / 0.04, 0, 1);
      const col = w < 0 ? [0.86, 0.15, 0.2] : [0.15, 0.75, 0.35];
      q = streamer(tP, tC, q, p[o] + nx * w * 0.012, p[o + 1], p[o + 2] + nz * w * 0.012, dx, dy, dz, nx * w, nz * w, st, w < 0 ? 0.6 : -0.6, tm * (9 + st * 9) + v * 7 + w, col);
    }
    this.tg.setDrawRange(0, q / 3);
    this.tg.attributes.position.needsUpdate = true; this.tg.attributes.color.needsUpdate = true;
    // grand-voile : penons de chute (ils décrochent quand on borde trop, battent quand la voile faseye)
    const m = (r.mg.attributes.position as T.BufferAttribute).array as Float32Array, dm = b.mainSheet - b.ideal.mainSheet, luff = r.sail.luffM;
    let k = 0;
    for (const v of [0.18, 0.38, 0.58, 0.8]) {
      const j = Math.round(v * NV), o = (j * (NU + 1) + NU) * 3, o1 = o - 3;
      let dx = m[o] - m[o1], dy = m[o + 1] - m[o1 + 1], dz = m[o + 2] - m[o1 + 2]; const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
      const st = Math.max(clamp((-dm - 0.04) / 0.06, 0, 1) * (v > 0.5 ? 1 : 0.6), luff * 0.7);
      const nx = side, col = v > 0.7 ? [0.95, 0.85, 0.1] : [0.86, 0.15, 0.2];
      k = streamer(this.mtP, this.mtC, k, m[o], m[o + 1], m[o + 2], dx, dy, dz, nx, 0, st, -0.2, tm * (8 + st * 10) + v * 11, col);
    }
    this.mtg.setDrawRange(0, k / 3);
    this.mtg.attributes.position.needsUpdate = true; this.mtg.attributes.color.needsUpdate = true;
  }

  private pts(n: number, sz: number[], life: number, alpha: number) {
    const g = new T.BufferGeometry(), pos = new Float32Array(n * 3), age = new Float32Array(n);
    g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('age', new T.BufferAttribute(age, 1));
    const m = new T.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { tex: { value: this.dotTex }, lum: { value: this.foamLum } },
      vertexShader: `attribute float age;varying float vA;void main(){vec4 mv=modelViewMatrix*vec4(position,1.);vA=age;gl_PointSize=min((${sz[0].toFixed(2)}+age*${sz[1].toFixed(2)})*300./-mv.z,${sz[2]}.);gl_Position=projectionMatrix*mv;}`,
      fragmentShader: `uniform sampler2D tex;uniform vec3 lum;varying float vA;void main(){float a=texture2D(tex,gl_PointCoord).a*(1.-vA/${life.toFixed(2)})*${alpha};gl_FragColor=vec4(lum,a);}`,
    });
    const o = new T.Points(g, m); o.frustumCulled = false; this.scene.add(o);
    return { g, pos, age, n };
  }

  /** Hauteur de la mer vue à l'écran : la houle de la physique plus le clapot du vent. */
  private wh(x: number, z: number): number { return waveH(x, z, this.rt, this.amp) + this.chopH(x, z); }
  private chopA = 0; private chopC = 1; private chopS = 0;
  private chopH(x: number, z: number): number {
    if (this.chopA < 0.01) return 0;
    let h = 0; const c = this.chopC, s = this.chopS, t = this.rt;
    for (const [A, dx, dz, k] of CHOP) h += A * Math.sin(k * ((dx * c - dz * s) * x + (dx * s + dz * c) * z) - Math.sqrt(9.8 * k) * t);
    return h * this.chopA;
  }

  private placeBoat(r: Rec, b: Boat, dt: number, isMe: boolean, pov: boolean): void {
    const X = b.x, Z = b.y, tm = this.rt, tack = b.twa >= 0 ? 1 : -1, aa = Math.abs(b.awa) / D;
    const fx = Math.sin(b.h), fz = -Math.cos(b.h);
    const G = r.geo, hl = G.L * 0.44, hb = b.cls.beam * 0.45;
    const y0 = this.wh(X, Z), pf = this.wh(X + fx * hl, Z + fz * hl), pb = this.wh(X - fx * hl, Z - fz * hl), pl = this.wh(X + fz * hb, Z - fx * hb) - this.wh(X - fz * hb, Z + fx * hb);
    // le foil soulage la coque ; un multicoque vole franchement et pivote sur son flotteur sous le vent
    const lift = G.flyH ? clamp((b.foilLift / 9.81 / b.cls.mass - 0.25) / 0.3, 0, 1) * G.flyH : Math.min(0.9, b.foilLift / 9.81 / 8000 * 1.6);
    r.heel += (b.heel - r.heel) * Math.min(1, dt * 4);
    const pivot = G.multiArm ? Math.sin(Math.min(Math.abs(r.heel), 20 * D)) * G.multiArm * 0.95 : 0;
    r.lift = (r.lift ?? 0) + (lift - (r.lift ?? 0)) * Math.min(1, dt * 1.5);
    // tenue à la mer : la coque ne colle pas aux vagues, elle a de l'inertie. Elle monte sur la vague, la dépasse,
    // décolle de la crête quand ça va vite (la mer se dérobe plus vite que la gravité) et retombe en tapant.
    const flyF = G.flyH ? clamp((r.lift ?? 0) / G.flyH, 0, 1) : 0, kn = b.v / 0.514444;
    r.fly = flyF;
    const yT = ((pf + pb) * 0.25 + y0 * 0.5) * 0.92 * (1 - 0.7 * flyF);
    const trim = clamp((kn - 9) * 0.0035, -0.012, 0.04) * (1 - flyF) - (b.knock > 0 ? 0.03 : 0); // l'étrave se lève au planing
    const pT = Math.atan2(pf - pb, 2 * hl) * (1 - 0.75 * flyF) + trim - lift * 0.02;
    const rT = Math.atan2(pl, 2 * hb) * 0.45 * (1 - 0.7 * flyF);
    const Dy = r.dyn ?? (r.dyn = { y: yT, vy: 0, p: pT, vp: 0, ro: rT, vro: 0, slam: 0 });
    if (Math.abs(Dy.y - yT) > 6) { Dy.y = yT; Dy.vy = 0; Dy.p = pT; Dy.vp = 0; }
    {
      const w = Math.sqrt(9.81 / Math.max(4, G.L * 0.55)) * 1.6, wp = w * 1.15, wr = w * 0.85;
      const ns = Math.min(8, Math.ceil(dt * 120)), h = dt / Math.max(1, ns);
      for (let k = 0; k < ns; k++) {
        const wet = Dy.y < yT + 0.04; // hors de l'eau, seule la gravité la rappelle
        let ay = (wet ? w * w * (yT - Dy.y) : w * w * 0.1 * (yT - Dy.y)) - 2 * (wet ? 0.34 : 0.05) * w * Dy.vy;
        if (ay < -9.81) ay = -9.81;
        Dy.vy += ay * h; Dy.y += Dy.vy * h;
        Dy.vp += (wp * wp * (pT - Dy.p) - 2 * 0.27 * wp * Dy.vp) * h; Dy.p += Dy.vp * h;
        Dy.vro += (wr * wr * (rT - Dy.ro) - 2 * 0.16 * wr * Dy.vro) * h; Dy.ro += Dy.vro * h;
      }
      Dy.slam -= dt;
    }
    const y = Dy.y;
    // l'étrave retombe dans la vague : coup de boutoir, gerbe d'eau, la caméra encaisse
    let slam = 0;
    if (Dy.slam <= 0 && flyF < 0.5 && b.v > 2.5 && Dy.vp < -0.16 && Dy.p < pT && pf > y - 0.2) {
      slam = clamp((-Dy.vp - 0.16) * 3 + (b.v - 2.5) * 0.04, 0.15, 1); Dy.slam = 0.7;
      if (isMe) this.shake += slam * 0.25;
    }
    r.yaw.position.set(X, y + r.lift + pivot - (b.knock > 0 ? 0.4 : 0), Z); r.yaw.rotation.y = -b.h;
    r.roll.rotation.set(Dy.p, 0, -tack * r.heel + Dy.ro, 'YXZ');
    if (r.sideS == null) r.sideS = -tack;
    // côté de la bôme : sous le vent (le vent vient de bâbord quand tack > 0 → bôme à tribord, +x)
    const gy = aa > 100, rate = dt * (gy ? 5 : 1.4); r.sideS += clamp(tack - r.sideS, -rate, rate);
    const ss = r.sideS;
    const md = mainAngle(b.mainSheet, b.trav), sl = r.sail;
    // faseyement progressif (0 = voile pleine, 1 = elle bat) et creux qui respire avec le vent
    const luffT = b.knock > 0 ? 1 : clamp((md + 4 - aa) / 10, 0, 1);
    sl.luffM += (luffT - sl.luffM) * Math.min(1, dt * 3);
    sl.breath += ((0.9 + Math.min(0.2, b.aws / 120)) * (1 + 0.06 * Math.sin(tm * 1.7 + X * 0.1)) - sl.breath) * Math.min(1, dt * 2);
    // bôme : poussée par le vent vers son angle d'écoute, elle balance et dépasse (ressort amorti)
    const lee = b.awa >= 0 ? 1 : -1, target = lee * clamp(md, -6, 85) * D * (b.knock > 0 ? 0.5 : 1);
    const kSpring = 9 + 14 * (1 - sl.luffM), cDamp = 2.6 + 3 * (1 - sl.luffM);
    const prevV = sl.boomV;
    sl.boomV += (kSpring * (target - sl.boom) - cDamp * sl.boomV) * Math.min(dt, 0.05);
    sl.boom += sl.boomV * Math.min(dt, 0.05);
    if (isMe && Math.abs(prevV) > 1.2 && Math.sign(prevV) !== Math.sign(sl.boomV) && Math.abs(sl.boom) > 0.6) this.onBoom(true); // la bôme arrive en butée
    r.boomG.rotation.y = sl.boom;
    if (Math.abs(sl.boom) > 0.02) sl.side = Math.sign(sl.boom);
    if (G.wingMast) r.mast.rotation.y = r.boomG.rotation.y * 0.45; // mât-aile pivotant
    const reefH = G.reefH[Math.min(b.reefs, G.reefH.length - 1)];
    const camber = (0.6 + 0.5 * clamp(1 - Math.abs(b.mainSheet - b.ideal.mainSheet) * 3, 0, 1)) * (1 - 0.9 * sl.luffM) * sl.breath;
    // bateaux lointains : voiles, cordages et skipper recalculés une image sur trois (fluidité à 15 bateaux)
    const camD = isMe ? 0 : Math.hypot(this.cam.position.x - X, this.cam.position.z - Z);
    r.lod = ((r.lod ?? 0) + 1) % 3;
    const heavy = camD < 300 || r.lod === 0;
    this.smallLod(r, isMe ? 0 : camD > MID_FAR ? 2 : camD > SMALL_FAR ? 1 : 0);
    if (heavy) this.setMain(r.mg, G, sl.side * clamp(Math.abs(sl.boom) * 6, 0.15, 1), reefH * (0.6 + 0.4 * b.mainPow), camber, sl.luffM, tm + X, b.aws);
    const head = b.cls.heads[b.head], hd = headAngle(head, b.headSheet);
    const hT = b.knock > 0 || aa < head.awaMin ? 1 : Math.max(clamp((hd + 4 - aa) / 10, 0, 1), 1 - b.headPow);
    sl.luffH += (hT - sl.luffH) * Math.min(1, dt * 3);
    if (heavy) this.setHead(r, b, ss, hd, b.headPow, sl.luffH, tm + Z);
    r.hmesh.visible = b.headPow > 0.02;
    r.keelG.rotation.z = b.keel * b.cls.keelMax * D;
    if (G.foilPos) {
      const [px, py] = G.foilPos(-1, b.foilP), [qx, qy] = G.foilPos(1, b.foilS);
      r.foilP.position.x = px; r.foilP.position.y = py; r.foilS.position.x = qx; r.foilS.position.y = qy;
    } else {
      r.foilP.position.x = -1.2 + (1 - b.foilP) * 2.4;
      r.foilS.position.x = 1.2 - (1 - b.foilS) * 2.4;
    }
    for (const rd of r.ruds) rd.rotation.y = b.rud * 0.8;
    // chariot de grand-écoute et barres franches
    r.car.position.x = clamp(b.trav, -1, 1) * ss * G.HW(G.TRAV_T) * 0.6;
    r.tiller.rotation.y = b.rud * 0.8;
    if (r.skipper) {
      r.skipper.root.visible = !(isMe && pov) && camD < MAN_FAR;
      setManLod(r.skipper.root, isMe || camD < MAN_NEAR ? 0 : 1);
      if (r.skipper.root.visible && (camD < 150 || heavy)) this.animSkipper(r, b, camD < 150 ? dt : dt * 3, tack);
    }
    if (r.crew) {
      r.crew.visible = camD < MAN_FAR;
      if (r.crew.visible) for (const m of r.crew.men) setManLod(m.sk.root, isMe || camD < MAN_NEAR ? 0 : 1);
      r.crew.rt = this.raceT;
      if (r.crew.visible && (camD < 150 || heavy)) r.crew.update(b, r, r.heel, r.roll.rotation.x, camD < 150 ? dt : dt * 3, tm);
      r.crew.men[0].sk.root.visible = r.crew.visible && !(isMe && pov); // en vue cockpit, on est le barreur
    }
    if (heavy) this.updateRopes(r, b, ss, tm, isMe);
    r.lb.visible = !isMe; r.used = true;
    if (isMe && r.hmesh.visible) this.setTells(r, b, ss, tm);
    // trace pour la carte d'écume
    r.trail.push(X, Z, b.h, b.knock > 0 ? b.v * 0.3 : b.v, tm, flyF);
    // embruns : moustaches d'étrave, gerbes quand elle tape, jet des safrans, gerbes des foils en vol
    const drops = this.drops, mists = this.mists, MAXD = 1800, near = isMe || camD < 500;
    if (b.knock <= 0 && near && drops.length < MAXD) {
      const wnd = this.wind, hull = 1 - flyF, rx = -fz, rz = fx;
      const bx = X + fx * G.L * 0.44, bz = Z + fz * G.L * 0.44, by = y + 0.3;
      const add = (x: number, yy: number, z: number, vx: number, vy: number, vz: number, mist = false) => {
        if (mist) { if (mists.length < 690) mists.push({ x, y: yy, z, vx, vy, vz, a: 0, wx: wnd.x, wz: wnd.z }); }
        else if (drops.length < MAXD) drops.push({ x, y: yy, z, vx, vy, vz, a: 0, wx: wnd.x, wz: wnd.z });
      };
      const emit = (rate: number, f: () => void) => { let n = rate; while (n > 0 && (n >= 1 || Math.random() < n)) { n--; f(); } };
      // moustaches : deux nappes qui s'ouvrent de part et d'autre de l'étrave
      emit(Math.max(0, b.v - 3) * dt * 40 * hull * (1 + Math.max(0, -Dy.vp) * 5) * (isMe ? 1.4 : 0.6), () => {
        const sd = Math.random() < 0.5 ? -1 : 1, o = 0.4 + Math.random() * G.L * 0.12, out = 2 + Math.random() * 3 + b.v * 0.22;
        add(bx - fx * o * 0.6 + rx * sd * (0.5 + o * 0.25), by, bz - fz * o * 0.6 + rz * sd * (0.5 + o * 0.25),
          fx * b.v * 0.55 + rx * sd * out, 1.2 + Math.random() * (1.2 + b.v * 0.22), fz * b.v * 0.55 + rz * sd * out);
        if (b.tws > 16 && Math.random() < 0.15) add(bx, by + 0.4, bz, fx * b.v * 0.4, 1 + Math.random() * 2, fz * b.v * 0.4, true);
      });
      // l'étrave tape : grosse gerbe en éventail et un nuage d'embruns que le vent emporte sur le pont
      if (slam > 0) {
        emit(40 + slam * 160 * (isMe ? 1 : 0.4), () => {
          const sd = Math.random() < 0.5 ? -1 : 1, out = 1.5 + Math.random() * (3 + slam * 5);
          add(bx + rx * sd * Math.random() * 1.2, by, bz + rz * sd * Math.random() * 1.2, fx * b.v * (0.5 + Math.random() * 0.4) + rx * sd * out, 3 + Math.random() * (3 + slam * 6), fz * b.v * (0.5 + Math.random() * 0.4) + rz * sd * out);
        });
        emit(12 + slam * 40, () => add(bx + (Math.random() - 0.5) * 3, by + 0.5 + Math.random() * 2, bz + (Math.random() - 0.5) * 3, fx * b.v * 0.6, 1.5 + Math.random() * 3, fz * b.v * 0.6, true));
      }
      // safrans et poupe : un jet d'eau qui monte en panache derrière le bateau quand ça va vite
      emit(Math.max(0, b.v - 6.5) * dt * 18 * (isMe ? 1 : 0.5), () => {
        const sx = X - fx * G.L * 0.5 + rx * (Math.random() - 0.5) * b.cls.beam * 0.6, sz = Z - fz * G.L * 0.5 + rz * (Math.random() - 0.5) * b.cls.beam * 0.6;
        add(sx, y + 0.1, sz, fx * b.v * 0.25 + (Math.random() - 0.5), 1 + Math.random() * (1 + b.v * 0.12), fz * b.v * 0.25 + (Math.random() - 0.5));
      });
      // la coque sort de l'eau : l'eau ruisselle tout du long ; elle y retombe : gerbe sur toute la longueur
      const liftF = G.flyH ? flyF : clamp((r.lift ?? 0) / 0.9, 0, 1), dF = liftF - (r.flyP ?? liftF); r.flyP = liftF;
      const hullY = y + (r.lift ?? 0) + pivot - 0.4;
      if (dF > 0.001 || liftF > 0.3) emit(Math.max(0, dF) * 900 + liftF * dt * 30 * (isMe ? 1 : 0.4), () => {
        const al = (Math.random() - 0.5) * G.L * 0.8, o = G.multiArm && Math.random() < 0.5 ? (b.twa >= 0 ? -1 : 1) * G.multiArm : (Math.random() - 0.5) * b.cls.beam * 0.4;
        add(X + fx * al + rx * o, hullY, Z + fz * al + rz * o, fx * b.v * 0.85, -Math.random() * 1.5, fz * b.v * 0.85);
      });
      if (dF < -0.006) emit(Math.min(220, -dF * 6000) * (isMe ? 1 : 0.4), () => {
        const al = (Math.random() - 0.3) * G.L * 0.7, sd = Math.random() < 0.5 ? -1 : 1, out = 2 + Math.random() * 5;
        add(X + fx * al + rx * sd * b.cls.beam * 0.25, y + 0.2, Z + fz * al + rz * sd * b.cls.beam * 0.25, fx * b.v * 0.6 + rx * sd * out, 2 + Math.random() * 5, fz * b.v * 0.6 + rz * sd * out);
      });
      // en vol : gerbes en queue de coq au foil sous le vent et aux safrans
      if (flyF > 0.15) {
        const lee = (b.twa >= 0 ? 1 : -1), arm = G.multiArm ?? 2;
        emit(flyF * Math.max(0, b.v - 6) * dt * 45 * (isMe ? 1 : 0.5), () => {
          const which = Math.random(), o = which < 0.55 ? lee * arm : which < 0.8 ? 0 : lee * arm * 0.95;
          const al = which < 0.55 ? -G.L * 0.05 : -G.L * 0.48;
          add(X + fx * al + rx * o, y - G.flyH! * 0.2, Z + fz * al + rz * o, fx * b.v * 0.35 + (Math.random() - 0.5) * 1.5, 2 + Math.random() * (2 + b.v * 0.15), fz * b.v * 0.35 + (Math.random() - 0.5) * 1.5);
          if (Math.random() < 0.1) add(X + fx * al + rx * o, y, Z + fz * al + rz * o, fx * b.v * 0.3, 1.5, fz * b.v * 0.3, true);
        });
      }
    }
  }

  /** De loin, on ne dessine plus les petites pièces du bateau : des dizaines d'appels de dessin en moins par bateau. */
  private smallLod(r: Rec, lv: number): void {
    if (!r.smalls) {
      const skip = new Set<T.Object3D>();
      const mark = (o: T.Object3D | null | undefined) => o?.traverse(q => skip.add(q));
      mark(r.skipper?.root); if (r.crew) for (const m of r.crew.men) mark(m.sk.root);
      skip.add(r.hmesh); r.smalls = []; r.mids = [];
      r.yaw.traverse(o => {
        const m = o as T.Mesh; if (!m.isMesh || skip.has(m) || m.geometry === r.mg || m.geometry === r.hg) return;
        if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
        const sc = Math.max(m.scale.x, m.scale.y, m.scale.z);
        const rad = m.geometry.boundingSphere!.radius * sc, cls = m.userData.lodCls as number | undefined;
        if (cls === 1 || (cls == null && rad < 0.45)) r.smalls!.push(m); else if (cls === 2 || (cls == null && rad < 1.6)) r.mids!.push(m);
      });
    }
    if ((r.lodLv ?? 0) === lv) return;
    if (r.smallHidden) { for (const m of r.smallHidden) m.visible = true; r.smallHidden = null; }
    if (lv > 0) { r.smallHidden = (lv > 1 ? r.smalls.concat(r.mids!) : r.smalls).filter(m => m.visible); for (const m of r.smallHidden) m.visible = false; }
    r.lodLv = lv;
  }

  /** Résolution adaptative : si les images ralentissent, on baisse la définition (et on la remonte quand ça va). */
  private pr = { cur: 0, max: 0, ema: 1 / 60, t: 0, good: 0, last: 0, shadowsOff: false };
  private adapt(): void {
    const P = this.pr, now = performance.now(), dt = P.last ? (now - P.last) / 1000 : 0; P.last = now;
    if (!P.max) { P.max = Math.min(window.devicePixelRatio || 1, 1.5); P.cur = P.max; }
    if (dt <= 0 || dt > 0.25) return; // onglet en arrière-plan, chargement : on ignore
    P.ema += (dt - P.ema) * 0.05; P.t += dt;
    if (P.t < 1.5) return;
    P.t = 0;
    // jamais en dessous de la définition native de l'écran (sinon ça pixélise) : d'abord la surdéfinition, puis les ombres
    if (P.ema > 1 / 50) {
      P.good = 0;
      if (P.cur > 1) { P.cur = Math.max(1, P.cur - 0.25); this.ren.setPixelRatio(P.cur); }
      else if (!P.shadowsOff && this.shadows) { P.shadowsOff = true; this.sun.castShadow = false; }
    } else if (P.ema < 1 / 58 && P.cur < P.max) { if (++P.good >= 4) { P.cur = Math.min(P.max, P.cur + 0.25); P.good = 0; this.ren.setPixelRatio(P.cur); } }
    else P.good = 0;
  }

  /** Empreintes des coques les plus proches de la caméra : la mer ne passe plus à travers les ponts. */
  private hullMask(cam: T.Camera): void {
    const L: { y: number; d: number; x: number; z: number; h: number; hl: number; hb: number; um: number; arm: number; amaHb: number; wsc: number; side: number }[] = [];
    const cx = cam.position.x, cz = cam.position.z;
    for (const [id, r] of this.boats3) {
      if (!r.used) continue;
      const b = this.lastBoats.get(id); if (!b) continue;
      const f = r.foot, lee = b.twa >= 0 ? 1 : -1, fly = r.fly, fl = clamp(r.geo.DECK * 0.45, 0.25, 0.9); // hauteur du plancher du cockpit
      if (f.arm) {
        // multicoque : seul le flotteur sous le vent est dans l'eau ; plus rien quand ça vole
        if (fly > 0.5) continue;
        L.push({ y: r.yaw.position.y + fl, d: Math.hypot(b.x - cx, b.y - cz), x: b.x, z: b.y, h: b.h, hl: f.hl, hb: fly > 0.2 ? 0 : f.hb, um: f.um, arm: f.arm, amaHb: f.amaHb, wsc: 1, side: lee });
      } else {
        // monocoque gîté : le bouchain au vent sort de l'eau, on resserre l'empreinte de ce côté
        L.push({ y: r.yaw.position.y + fl, d: Math.hypot(b.x - cx, b.y - cz), x: b.x, z: b.y, h: b.h, hl: f.hl, hb: f.hb, um: f.um, arm: 0, amaHb: 0, wsc: clamp(1 - Math.abs(r.heel) * 1.4, 0.35, 1), side: lee });
      }
    }
    for (const s of this.decor.hulls()) L.push({ y: s.y, d: Math.hypot(s.x - cx, s.z - cz), x: s.x, z: s.z, h: s.h, hl: s.L / 2, hb: s.B / 2 * 0.92, um: -0.15, arm: 0, amaHb: 0, wsc: 1, side: 1 });
    L.sort((a, b) => a.d - b.d);
    const A = this.wU.hA.value as T.Vector4[], B = this.wU.hB.value as T.Vector4[], C = this.wU.hC.value as T.Vector4[];
    let n = 0;
    for (const o of L) {
      if (n >= NH || o.d > 400) break;
      A[n].set(o.x, o.z, Math.cos(o.h), Math.sin(o.h)); B[n].set(o.y, o.hl, o.hb, o.um);
      // la = travers * side : côté positif = sous le vent ; wsc resserre le côté au vent
      C[n].set(o.arm, o.amaHb, o.wsc, o.side); n++;
    }
    this.wU.nH.value = n;
  }

  /** Sources de sillage : les bateaux de la course et le trafic du décor. */
  private wakeSrcs(): WakeSrc[] {
    const out: WakeSrc[] = [];
    for (const [id, r] of this.boats3) {
      if (!r.used) continue;
      const b = this.lastBoats.get(id); if (!b) continue;
      const G = r.geo, arm = G.multiArm;
      out.push({ trail: r.trail, x: b.x, z: b.y, h: b.h, v: b.knock > 0 ? b.v * 0.3 : b.v, L: G.L, B: arm ? b.cls.beam * 0.35 : b.cls.beam, fly: r.fly, foils: arm ? [-arm * 0.95, arm * 0.95, 0] : [-1, 1], k: arm ? 0.8 : 1 });
    }
    return out.concat(this.decor.wakeSrcs());
  }

  /** Caméra de test (gros plans). */
  debugCam: { p: number[]; t: number[] } | null = null;
  private sv = new T.Vector3(); private sv2 = new T.Vector3(); private sv3 = new T.Vector3(); private sq = new T.Quaternion();
  /** Point du pont (coordonnées du bateau) → monde. */
  private toWorld(r: Rec, x: number, y: number, z: number, out: T.Vector3): T.Vector3 { return r.roll.localToWorld(out.set(x, y, z)); }

  /**
   * Skipper : à la barre côté au vent, une main sur le stick ; au virement il traverse en se baissant sous la bôme,
   * puis mouline sur le winch sous le vent ; quand il règle le foc il reprend le bout à pleines mains ;
   * pendant un changement de voile il mouline à la colonne. Il compense la gîte et regarde autour de lui.
   */
  private animSkipper(r: Rec, b: Boat, dt: number, tack: number): void {
    const k = r.sk, S = r.skipper!, tm = this.rt, G = r.geo, P = G.sk!, deckY = G.deckY, HZ = G.HZ, HW = G.HW, WINCHES = G.WINCHES, EXT_L = G.EXT_L;
    // réglages en cours ?
    if (k.lastHead >= 0) {
      // seuls les réglages francs comptent (l'assistance fait de petites retouches en permanence)
      const vh = Math.abs(b.headSheet - k.lastHead) / Math.max(dt, 1e-3), vm = Math.abs(b.mainSheet - k.lastMain) / Math.max(dt, 1e-3);
      if (vh > 0.08) k.trimT = 1.4; else k.trimT = Math.max(0, k.trimT - dt);
      if (vm > 0.06) k.mainT = 1; else k.mainT = Math.max(0, k.mainT - dt);
    }
    k.lastHead = b.headSheet; k.lastMain = b.mainSheet;
    if (!k.tack) k.tack = tack;
    if (tack !== k.tack) { k.tack = tack; k.mode = 'grind'; k.timer = 3.8; }
    if (b.task) k.mode = 'pedestal';
    else if (k.mode === 'pedestal') k.mode = 'helm';
    if (k.mode === 'grind') { k.timer -= dt; if (k.timer <= 0) k.mode = k.trimT > 0 ? 'trim' : 'helm'; }
    else if (k.mode === 'helm' && k.trimT > 0.9 && b.headPow > 0.5) k.mode = 'trim';
    else if (k.mode === 'trim' && k.trimT <= 0) k.mode = 'helm';
    // où il va
    const tx = k.mode === 'helm' ? -tack * P.helmX : k.mode === 'pedestal' ? 0 : tack * P.trimX;
    const tt = k.mode === 'helm' ? P.helmT : k.mode === 'pedestal' ? P.pedT : P.trimT;
    const dx = tx - k.x, dz = (tt - k.t) * G.L, d = Math.hypot(dx, dz), walking = d > 0.08;
    if (walking) { const f = Math.min(1, 2.6 * dt / d); k.x += dx * f; k.t += (tt - k.t) * f; k.walk += dt * 10; }
    const yawT = walking ? Math.atan2(-dx, -dz) : k.mode === 'helm' ? -tack * 0.35 : k.mode === 'pedestal' ? 0 : -tack * Math.PI / 2;
    k.yaw += norm(yawT - k.yaw) * Math.min(1, dt * 6);
    const ducking = walking && Math.abs(k.x) < 0.9 && !G.multiArm; // passe sous la bôme
    const hd = r.heel / D, hike = k.mode === 'helm' ? clamp((hd - 12) / 20, 0, 1) : 0;
    S.root.position.set(k.x, deckY(k.t, clamp(k.x / HW(k.t), -1, 1)), HZ(k.t));
    S.root.rotation.set(-(r.roll.rotation.x) * 0.6, k.yaw, tack * r.heel * 0.75, 'YXZ');
    // mains
    const W = (x: number, y: number, z: number, o: T.Vector3) => this.toWorld(r, x, y, z, o);
    let hL: T.Vector3 | null = null, hR: T.Vector3 | null = null, bend = 0.1, crouch = 0.25, look = 0;
    for (const h of r.handles) h.visible = false;
    r.tailHand = null;
    if (b.knock > 0) { crouch = 0.9; hL = W(k.x - 0.3, deckY(k.t, 0.9) + 0.55, HZ(k.t) - 0.2, this.sv); hR = W(k.x + 0.3, deckY(k.t, 0.9) + 0.55, HZ(k.t) - 0.2, this.sv2); }
    else if (walking) { crouch = ducking ? 0.75 : 0.2; bend = ducking ? 0.5 : 0.15; }
    else if (k.mode === 'helm') {
      // le stick part du bout de la barre vers la main du skipper
      r.tillerExt.getWorldPosition(this.sv3);
      const grip = W(k.x + tack * 0.42, S.root.position.y + 0.92 - 0.25 * hike, HZ(k.t) + 0.05, this.sv);
      const dir = this.sv2.copy(grip).sub(this.sv3), len = dir.length(); dir.normalize();
      const tillerQ = r.tillerExt.parent!.getWorldQuaternion(this.sq).invert();
      r.tillerExt.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), dir.clone().applyQuaternion(tillerQ));
      grip.copy(this.sv3).addScaledVector(dir, Math.min(len, EXT_L - 0.06));
      const inboard = tack > 0 ? 'R' : 'L';
      // l'autre main : l'écoute de grand-voile (elle tire quand on borde), sinon sur la filière
      const pull = k.mainT > 0 ? Math.sin(tm * 9) * 0.18 : 0;
      const other = W(k.x - tack * 0.35, S.root.position.y + 0.75 + pull * 0.5, HZ(k.t) - 0.25 + pull, this.sv2);
      if (inboard === 'R') { hR = grip; hL = other; } else { hL = grip; hR = other; }
      crouch = 0.3 + hike * 0.4; bend = 0.05; look = -tack * 0.25 + Math.sin(tm * 0.31) * 0.45 + Math.sin(tm * 0.13) * 0.2;
    } else if (k.mode === 'grind') {
      // manivelle sur le winch sous le vent
      const side = tack > 0 ? 1 : 0, h = r.handles[side]; h.visible = true;
      k.crank += dt * 7; h.rotation.y = k.crank;
      for (const w of r.winches) if (w.i === 0 && w.sx === tack) w.g.rotation.y += dt * 3;
      h.children[1].getWorldPosition(this.sv); hL = this.sv; hR = this.sv2.copy(this.sv).add(this.sv3.set(0, 0.05, 0));
      crouch = 0.35; bend = 0.55; look = 0;
    } else if (k.mode === 'trim') {
      // il reprend le bout : les mains alternent entre le winch et le corps
      const wp = WINCHES[0], wx = tack * wp.x, wy = deckY(wp.t, wp.x / HW(wp.t)) + 0.4, wz = HZ(wp.t);
      const ph = tm * 6, a = (Math.sin(ph) + 1) / 2, c = (Math.sin(ph + Math.PI) + 1) / 2;
      hL = W(wx + (k.x - wx) * a * 0.7, wy + 0.1 - a * 0.25, wz + 0.1, this.sv);
      hR = W(wx + (k.x - wx) * c * 0.7, wy + 0.1 - c * 0.25, wz - 0.1, this.sv2);
      for (const w of r.winches) if (w.i === 0 && w.sx === tack) w.g.rotation.y += dt * 2;
      r.tailHand = new T.Vector3(wx + (k.x - wx) * 0.6, wy - 0.15, wz);
      crouch = 0.3; bend = 0.45;
    } else {
      // colonne de moulin à café
      r.pedCrank.rotation.x -= dt * 6;
      r.pedCrank.children[1].getWorldPosition(this.sv); r.pedCrank.children[3].getWorldPosition(this.sv2);
      hL = this.sv; hR = this.sv2; crouch = 0.25; bend = 0.6;
    }
    S.update({ handL: hL, handR: hR, lean: tack * hike * 0.35, bend, crouch, walk: walking ? k.walk : null, look, t: tm });
  }

  private ropeMats: { lee: T.MeshStandardMaterial; wind: T.MeshStandardMaterial; main: T.MeshStandardMaterial; wire: T.MeshStandardMaterial; hal: T.MeshStandardMaterial } | null = null;

  /** Cordages 3D du bateau du joueur, et lumière sous la casquette. */
  private makeTubes(r: Rec): NonNullable<Rec['tubes']> {
    if (!this.ropeMats) this.ropeMats = {
      lee: new T.MeshStandardMaterial({ map: braidTex('#ff6a1f', '#ffd0a8'), roughness: 0.8 }),
      wind: new T.MeshStandardMaterial({ map: braidTex('#2f7de1', '#bcd8ff'), roughness: 0.8 }),
      main: new T.MeshStandardMaterial({ map: braidTex('#f2f2ee', '#3a4a5a'), roughness: 0.8 }),
      wire: new T.MeshStandardMaterial({ map: braidTex('#c3c9ce', '#8d969d'), roughness: 0.3, metalness: 0.85 }),
      hal: new T.MeshStandardMaterial({ map: braidTex('#e53935', '#ffd0c8'), roughness: 0.8 }),
    };
    const lee = new Rope(170, 0.016, this.ropeMats.lee), wind = new Rope(150, 0.014, this.ropeMats.wind), main = new Rope(110, 0.014, this.ropeMats.main);
    const stay = new Rope(40, 0.006, this.ropeMats.wire), hal = new Rope(12, 0.008, this.ropeMats.hal), tack = new Rope(12, 0.008, this.ropeMats.hal);
    r.roll.add(lee.mesh, wind.mesh, main.mesh, stay.mesh, hal.mesh, tack.mesh);
    const light = new T.PointLight('#dff0ff', 2.2, 6, 1.5); light.position.set(0, r.geo.deckY(0.76, 0) + 1.25, r.geo.HZ(0.76)); light.visible = !r.crew; r.roll.add(light);
    return { lee, wind, main, stay, hal, tack, light, lastHead: -1, lastMain: -1, lastLee: 0 };
  }

  /**
   * Écoutes de voile d'avant (bordée sous le vent, molle au vent qui faseye), grand-écoute en palan.
   * Une seule polyligne par cordage : point d'écoute → poulie de renvoi → tours sur le winch → mou lové dans le cockpit.
   */
  private updateRopes(r: Rec, b: Boat, ss: number, tm: number, detailed: boolean): void {
    const G = r.geo, sc = G.L / 18.28, lee = ss >= 0 ? 1 : -1, wp = G.WINCHES[0], aws = b.aws, crew = r.crew;
    const winch = (sx: number) => { const t = wp.t, x = sx * wp.x; return [x, G.deckY(t, x / G.HW(t)), G.HZ(t)]; };
    const wy = wp.r > 0.12 ? 0.1 : 0.06, wh = wp.r > 0.12 ? 0.16 : 0.1;
    const curve = (out: number[][], a: number[], c: number[], sag: number, k: number, flut = 0, floorY = -9) => {
      for (let i = 1; i <= k; i++) {
        const u = i / k, w = 4 * u * (1 - u);
        let y = a[1] + (c[1] - a[1]) * u - sag * w;
        const fx = flut ? Math.sin(tm * 7 + u * 9) * flut * w : 0, fy = flut ? Math.cos(tm * 5.3 + u * 7) * flut * 0.6 * w : 0;
        y = Math.max(y + fy, floorY);
        out.push([a[0] + (c[0] - a[0]) * u + fx, y, a[2] + (c[2] - a[2]) * u]);
      }
    };
    const wrap = (out: number[][], c: number[], rad: number, turns: number, dir: number) => {
      const steps = Math.round(turns * 16), a0 = dir > 0 ? Math.PI : 0;
      for (let i = 0; i <= steps; i++) { const a = a0 + dir * i / 16 * Math.PI * 2; out.push([c[0] + Math.cos(a) * rad, c[1] + wy + i / steps * wh, c[2] + Math.sin(a) * rad]); }
    };
    const coil = (out: number[][], c: number[], turns: number) => {
      const steps = Math.round(turns * 14);
      for (let i = 0; i <= steps; i++) { const a = i / 14 * Math.PI * 2, rr = (0.24 - 0.12 * i / steps) * Math.max(0.6, sc); out.push([c[0] + Math.cos(a) * rr, c[1] + 0.02 + i * 0.002, c[2] + Math.sin(a) * rr]); }
    };
    const v3 = (p: T.Vector3) => [p.x, p.y, p.z];
    const jibLee: number[][] = [], jibWind: number[][] = [];
    if (b.headPow > 0.05) {
      const id = b.cls.heads[b.head].id, big = G.big.includes(id), ld = big ? G.leadBig : G.lead;
      const lead = (sx: number) => [sx * G.HW(ld.t) * ld.k, G.deckY(ld.t, ld.k) + 0.1, G.HZ(ld.t)];
      const clew = [r.clew.x, r.clew.y, r.clew.z];
      // écoute bordée : légère vibration sous la tension
      const vib = Math.min(0.02, aws * 0.0008);
      const Ll = lead(lee);
      jibLee.push(clew); curve(jibLee, clew, Ll, 0.04 * sc, 12, vib);
      if (crew && big) {
        // écoute de spi : de la poulie arrière directement dans les mains du régleur
        curve(jibLee, Ll, v3(crew.sheetTail), 0.05, 10);
      } else {
        const Wl = winch(lee);
        curve(jibLee, Ll, [Wl[0] - lee * wp.r, Wl[1] + wy, Wl[2]], 0.02, 8);
        wrap(jibLee, Wl, wp.r + 0.018, 3, lee);
        if (crew) curve(jibLee, jibLee[jibLee.length - 1], v3(crew.sheetTail), 0.12, 10, 0, G.deckY(0.75, 0) + 0.02);
        else {
          const tailFloor = G.deckY(0.85, 0.35), cp = [lee * 0.75, tailFloor, G.HZ(0.87)];
          curve(jibLee, jibLee[jibLee.length - 1], cp, 0.1, 8, 0, tailFloor + 0.02);
          coil(jibLee, cp, 2.5);
        }
      }
      // écoute au vent : molle, elle faseye dans le vent apparent
      const flap = (0.08 + Math.min(0.35, aws * 0.012)) * Math.max(0.5, sc);
      const Lw = lead(-lee);
      jibWind.push(clew); curve(jibWind, clew, Lw, 1.4 * sc, 22, flap, G.deckY(0.3, 0) - 0.35 * sc);
      if (crew && big) {
        const cw = [-lee * G.HW(0.75) * 0.5, G.deckY(0.75, 0.5), G.HZ(0.77)];
        curve(jibWind, Lw, cw, 0.15, 8, flap * 0.3, cw[1] + 0.02); coil(jibWind, cw, 1.5);
      } else {
        const Ww = winch(-lee);
        curve(jibWind, Lw, [Ww[0] + lee * wp.r, Ww[1] + wy, Ww[2]], 0.18 * sc, 8, flap * 0.3);
        wrap(jibWind, Ww, wp.r + 0.016, 1, -lee);
        const cw = crew ? [-lee * G.HW(0.72) * 0.45, G.deckY(0.72, 0.45), G.HZ(0.73)] : [-lee * 0.8, G.deckY(0.87, 0.4), G.HZ(0.9)];
        curve(jibWind, jibWind[jibWind.length - 1], cw, 0.1, 6, 0, cw[1] + 0.02); coil(jibWind, cw, 1.5);
      }
    }
    // grand-écoute : palan à 4 brins entre la bôme et le chariot, puis vers la colonne (IMOCA) ou la main du régleur
    const main: number[][] = [];
    {
      const ba = r.boomG.rotation.y, bp = r.boomG.position, sb = G.sheetOnBoom;
      const be = [bp.x + Math.sin(ba) * sb, bp.y - 0.2 * sc, bp.z + Math.cos(ba) * sb];
      const car = r.car.position, cp = [car.x, car.y + 0.06, car.z], o0 = 0.05 * Math.max(0.6, sc);
      for (let i = 0; i < 4; i++) { const o = (i - 1.5) * o0, top = [be[0] + o, be[1], be[2]], bot = [cp[0] + o, cp[1], cp[2]]; main.push(i % 2 ? bot : top, i % 2 ? top : bot); }
      if (crew) curve(main, main[main.length - 1], v3(crew.mainTail), 0.15, 10, 0, G.deckY(0.78, 0) + 0.02);
      else curve(main, main[main.length - 1], [0, G.deckY(0.8, 0) + 0.95, G.HZ(0.8)], 0.35, 10);
    }
    // étai qui suit le guindant du foc, drisse en tête, hale-bas d'amure du spi jusqu'au bout-dehors, anneau d'écoute
    const stay: number[][] = [], hal: number[][] = [], tackL: number[][] = [];
    if (crew) {
      const id = b.cls.heads[b.head].id, big = G.big.includes(id), up = b.headPow > 0.05;
      const fs0 = [0, G.deckY(0, 0) + 0.12, G.HZ(0) + 0.15], fs1 = [0, G.DECK + 11.3, G.MAST_Z - 0.05];
      if (up && !big) {
        const p = (r.hg.attributes.position as T.BufferAttribute).array as Float32Array;
        stay.push(fs0); for (let j = 0; j <= NV; j++) { const o = j * (NU + 1) * 3; stay.push([p[o], p[o + 1], p[o + 2]]); } stay.push(fs1);
      } else stay.push(fs0, fs1);
      if (up) hal.push([r.headPt.x, r.headPt.y, r.headPt.z], [0, r.headPt.y + 0.18, G.MAST_Z - 0.07]);
      if (up && big && r.sprit) tackL.push([0, r.sprit.position.y, r.sprit.position.z - 1.0], [r.tackPt.x, r.tackPt.y, r.tackPt.z]);
      if (r.ring) { r.ring.visible = up; r.ring.position.copy(r.clew); r.ring.rotation.set(0, r.boomG.rotation.y, Math.PI / 2); }
    }
    if (detailed) {
      const T2 = r.tubes ?? (r.tubes = this.makeTubes(r));
      T2.lee.update(jibLee); T2.wind.update(jibWind); T2.main.update(main);
      T2.stay.update(stay); T2.hal.update(hal); T2.tack.update(tackL);
      // le cordage défile quand on borde ou choque, le winch tourne
      const M = this.ropeMats!;
      if (T2.lastHead >= 0) {
        const dh = b.headSheet - T2.lastHead, dm = b.mainSheet - T2.lastMain;
        (M.lee.map as T.Texture).offset.x -= dh * 60; (M.main.map as T.Texture).offset.x -= dm * 40;
        for (const w of r.winches) if (w.i === 0 && w.sx === lee) w.g.rotation.y += dh * 25;
      }
      if (T2.lastLee !== lee) T2.lastLee = lee;
      T2.lastHead = b.headSheet; T2.lastMain = b.mainSheet;
      r.ropes.visible = false;
      return;
    }
    // bateaux lointains : simples traits
    const P = r.ropePos, Cc = r.ropeCol, max = P.length / 6; let n = 0;
    const strip = (pts: number[][], col: number[]) => { for (let i = 1; i < pts.length && n < max; i++) { P.set(pts[i - 1], n * 6); P.set(pts[i], n * 6 + 3); Cc.set(col, n * 6); Cc.set(col, n * 6 + 3); n++; } };
    strip(jibLee, [1, 0.45, 0.15]); strip(jibWind, [0.25, 0.55, 1]); strip(main, [0.92, 0.92, 0.88]);
    strip(stay, [0.72, 0.75, 0.78]); strip(hal, [0.9, 0.25, 0.2]); strip(tackL, [0.9, 0.25, 0.2]);
    r.ropes.geometry.setDrawRange(0, n * 2);
    r.ropes.geometry.attributes.position.needsUpdate = true; r.ropes.geometry.attributes.color.needsUpdate = true;
  }

  resize(w: number, h: number): void {
    this.ren.setSize(w, h, false);
    this.cam.aspect = w / Math.max(1, h); this.cam.updateProjectionMatrix();
  }

  render(g: Game, boats: Boat[], me: Boat, dt: number, rt: number, view: 'pov' | 'chase' | 'tv'): void {
    this.raceT = g.t; this.adapt();
    this.rt = rt; this.amp = g.waveAmp;
    {
      const wd = me.h - me.twa, ca = clamp((me.tws - 6) / 16, 0, 1.4) * (0.45 + 0.55 * Math.min(1.3, this.amp));
      this.chopA += (ca - this.chopA) * Math.min(1, dt * 0.2); this.chopC = Math.cos(wd); this.chopS = Math.sin(wd);
      this.wU.cA.value = this.chopA; (this.wU.crot.value as T.Vector2).set(this.chopC, this.chopS);
    }
    (this.wU.rot.value as T.Vector2).set(SWELL.c, SWELL.s);
    this.wU.chop.value = clamp(0.35 + me.tws / 16, 0.35, 2.2);
    if (g.venue.id !== this.venueId) this.setVenue(g);
    if (g.sky !== this.skyId) this.setSky(g.sky);
    this.setCourse(g.course);
    const tm = rt, pov = view === 'pov' && !g.demo, cam = this.cam, look = this.look;
    for (const r of this.boats3.values()) r.used = false;
    let meR: Rec | null = null;
    { const wd = me.h - me.twa, ws = me.tws * 0.514444; this.wind.x = -Math.sin(wd) * ws; this.wind.z = Math.cos(wd) * ws; }
    this.lastBoats.clear(); for (const b of boats) this.lastBoats.set(b.id, b);
    boats.forEach((b, i) => {
      let r = this.boats3.get(b.id);
      if (!r || r.name !== b.name || r.cls !== b.cls.id || r.col !== b.col) { if (r) this.scene.remove(r.yaw); r = this.mkBoat(b, String(7 + i * 13)); this.boats3.set(b.id, r); }
      this.placeBoat(r, b, dt, b === me, pov);
      if (b === me) meR = r;
    });
    for (const r of this.boats3.values()) r.yaw.visible = r.used;
    this.decor.update(g, boats, me, dt, rt, this.amp);
    this.updateGrains(g);
    this.updateWeather(g, dt);
    for (const r of this.boats3.values()) r.navG.visible = this.night;
    if (this.night) {
      for (const bm of this.beams) bm.g.rotation.y = tm * 0.9 + bm.ph;
      for (const o of [...this.marks3, this.pin3]) { const fl = o.userData.flash as T.Sprite | undefined; if (fl) fl.visible = ((tm + o.position.x * 0.01) % 2.5) < 0.35; }
    } else for (const o of [...this.marks3, this.pin3]) { const fl = o.userData.flash as T.Sprite | undefined; if (fl) fl.visible = false; }
    this.decor.setNight(this.night, tm);
    const drops = this.drops, spray = this.spray;
    // gouttes : gravité et un peu de vent ; la brume flotte et part avec le vent
    const dk = Math.min(1, dt * 0.9), mk = Math.min(1, dt * 1.8);
    for (let i = drops.length - 1; i >= 0; i--) {
      const d = drops[i]; d.a += dt; d.vy -= 9.8 * dt;
      if (d.wx != null) { d.vx += (d.wx - d.vx) * dk; d.vz += (d.wz! - d.vz) * dk; }
      d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
      if (d.a > 1.6 || d.y < this.wh(d.x, d.z) - 0.3) { drops[i] = drops[drops.length - 1]; drops.pop(); }
    }
    const mists = this.mists, mist = this.mist;
    for (let i = mists.length - 1; i >= 0; i--) {
      const d = mists[i]; d.a += dt; d.vy -= 1.2 * dt;
      d.vx += ((d.wx ?? 0) - d.vx) * mk; d.vz += ((d.wz ?? 0) - d.vz) * mk; d.vy *= 1 - mk * 0.5;
      d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
      if (d.a > 2.6) { mists[i] = mists[mists.length - 1]; mists.pop(); }
    }
    mists.forEach((d, i) => { mist.pos[i * 3] = d.x; mist.pos[i * 3 + 1] = d.y; mist.pos[i * 3 + 2] = d.z; mist.age[i] = d.a; });
    mist.g.setDrawRange(0, mists.length); mist.g.attributes.position.needsUpdate = true; mist.g.attributes.age.needsUpdate = true;
    // sillages, vagues d'étrave et écume des coques, peints dans la carte que lit la mer
    // carte d'écume : préparée ici, peinte par la carte graphique juste avant le rendu
    this.wakeMap.draw(this.wakeSrcs(), me.x, me.y, tm);
    this.hullMask(cam);
    drops.forEach((d, i) => { spray.pos[i * 3] = d.x; spray.pos[i * 3 + 1] = d.y; spray.pos[i * 3 + 2] = d.z; spray.age[i] = d.a; });
    spray.g.setDrawRange(0, drops.length); spray.g.attributes.position.needsUpdate = true; spray.g.attributes.age.needsUpdate = true;
    // tremblement : vitesse + coups de mer
    const kn = Math.max(0, me.v) / 0.514444;
    this.shake = this.shake * Math.exp(-dt * 3) + Math.max(0, kn - 12) * 0.0006 * dt * 60;
    this.moveFlecks(me, dt);
    // caméra
    if (look.idle > 2) { look.yaw *= 1 - Math.min(1, dt * 1.2); look.pitch *= 1 - Math.min(1, dt * 1.2); }
    look.idle += dt;
    const X = me.x, Z = me.y, mr = meR as Rec | null;
    if (pov && mr) {
      // vue cockpit : à la barre, derrière la casquette
      mr.yaw.updateMatrixWorld(true);
      if (mr.crew) { mr.crew.men[0].sk.head.getWorldPosition(this.hw); this.hw.y += 0.08; } // dans les yeux du barreur
      else { const G = mr.geo, k = G.sk!; this.hw.set(-(me.twa >= 0 ? 1 : -1) * k.helmX, G.deckY(k.helmT, 0.6) + 1.7, G.HZ(k.helmT + 0.055 * 18.28 / G.L)); mr.roll.localToWorld(this.hw); } // debout à la barre, côté au vent
      cam.position.copy(this.hw);
      const tack = me.twa >= 0 ? 1 : -1;
      this.eul.set(-0.06 + mr.roll.rotation.x * 0.6 + look.pitch, -me.h + look.yaw, -tack * mr.heel * 0.55, 'YXZ'); cam.quaternion.setFromEuler(this.eul);
      this.setFov(74 + clamp((kn - 8) * 0.7, 0, 16), dt);
    } else if (view === 'tv' && mr) {
      this.tvCam(me, mr, dt, kn, tm);
    } else {
      if (this.camYaw == null) this.camYaw = me.h;
      this.camYaw = norm(this.camYaw + norm(me.h - this.camYaw) * Math.min(1, dt * 1.6));
      // caméra basse et proche : la mer défile ; elle recule un peu et s'élargit avec la vitesse
      const k = mr ? 0.45 + 0.55 * mr.geo.L / 18.28 : 1; // caméra plus proche d'un petit bateau
      const cy = this.camYaw + look.yaw + 0.3, dist = 24 * k + kn * 0.25 - look.pitch * 14, tx = X - Math.sin(cy) * dist, tz = Z + Math.cos(cy) * dist, ty = 6.5 * k + kn * 0.08 + look.pitch * -18;
      if (Math.hypot(cam.position.x - tx, cam.position.z - tz) > 200) cam.position.set(tx, ty, tz);
      cam.position.lerp(this.tmp.set(tx, Math.max(3, ty), tz), Math.min(1, dt * 3));
      cam.lookAt(X + Math.sin(cy) * 10, 7 * k, Z - Math.cos(cy) * 10);
      this.setFov(58 + clamp((kn - 8) * 0.9, 0, 22), dt);
    }
    // caméra de test (gros plans) : position et cible dans le repère du bateau
    if (this.debugCam && mr) {
      const dc = this.debugCam;
      cam.position.copy(mr.roll.localToWorld(this.tmp.set(dc.p[0], dc.p[1], dc.p[2])));
      cam.lookAt(mr.roll.localToWorld(this.hw.set(dc.t[0], dc.t[1], dc.t[2])));
    }
    // mer + risées
    const wU = this.wU;
    wU.t.value = tm; wU.amp.value = this.amp;
    (wU.off.value as T.Vector2).set(cam.position.x, cam.position.z);
    this.gTimer -= dt;
    if (this.gTimer <= 0) {
      this.gTimer = 0.4;
      const gN = this.gN, gs = this.gS, gx = Math.round(cam.position.x / 50) * 50, gz = Math.round(cam.position.z / 50) * 50;
      (wU.gC.value as T.Vector2).set(gx, gz);
      for (let j = 0; j < gN; j++) for (let i = 0; i < gN; i++) {
        const wx = gx + ((i + 0.5) / gN - 0.5) * gs, wz = gz + ((j + 0.5) / gN - 0.5) * gs;
        this.gData[j * gN + i] = clamp((g.wind.speedAt(wx, wz, g.t) - g.met.base) / (7 * g.met.gust), 0, 1) * 255;
      }
      this.gTex.needsUpdate = true;
    }
    this.marks3.forEach((o, i) => { o.position.y = this.wh(o.position.x, o.position.z) * 0.8 - 0.2; o.rotation.z = Math.sin(tm * 1.3 + i) * 0.06; o.rotation.x = Math.cos(tm * 1.1 + i) * 0.05; });
    this.pin3.position.y = this.wh(this.pin3.position.x, 0) * 0.8 - 0.2;
    for (const t of this.towers) { t.position.y = this.wh(t.position.x, t.position.z) * 0.8 - 0.2; t.rotation.z = Math.sin(tm * 1.1 + t.position.x) * 0.05; }
    this.floats.update((x, z) => this.wh(x, z), 1);
    this.cb.position.y = this.wh(this.cb.position.x, 0) * 0.5; this.cb.rotation.z = Math.sin(tm * 0.9) * 0.03;
    const nm = !g.demo && !me.ocs && me.leg >= 1 && me.leg <= g.course.marks.length ? g.course.marks[me.leg - 1] : null;
    this.ring.visible = !!nm && nm.island == null;
    this.updateMarkers(g, nm, tm);
    if (nm) { this.ring.position.set(nm.x, 0.6, nm.y); this.ring.material.opacity = 0.35 + 0.25 * Math.sin(tm * 4); }
    this.line.material.opacity = me.leg === 0 || me.leg > g.course.marks.length || me.ocs ? 0.95 : 0.3;
    this.flagM.color.set(g.t < 0 ? '#3d7bd9' : '#ff6a1f');
    if (this.shake > 0.0005) {
      const s = Math.min(0.03, this.shake * 0.08 + (kn / 30) ** 2 * 0.004);
      cam.rotateX(Math.sin(tm * 23) * s * 0.6 + Math.sin(tm * 41) * s * 0.4);
      cam.rotateZ(Math.sin(tm * 17 + 1) * s * 0.5);
    }
    // flèche du cap conseillé, posée sur l'eau devant le bateau
    this.arrow.visible = !g.demo && g.advice != null && me.fin == null && view === 'chase';
    if (this.arrow.visible) {
      // devant l'étrave (toujours dans le champ), orientée vers le cap conseillé
      const a = g.advice!, d = 26;
      const ax = me.x + Math.sin(me.h) * d, az = me.y - Math.cos(me.h) * d;
      this.arrow.position.set(ax, this.wh(ax, az) * 0.8 + 0.4, az); this.arrow.rotation.y = -a;
      this.arrow.material.opacity = 0.55 + 0.25 * Math.sin(tm * 5); this.arrow.scale.setScalar(1.7);
    }
    this.sun.position.set(me.x + this.sunDir.x * 100, this.sunDir.y * 100, me.y + this.sunDir.z * 100); this.sun.target.position.set(me.x, 0, me.y);
    this.wakeMap.render(this.ren);
    this.ren.render(this.scene, cam);
  }

  /** Plan d'eau : îles, eau, décor. */
  private setVenue(g: Game): void {
    this.venueId = g.venue.id;
    for (const c of [...this.islG.children]) { this.islG.remove(c); c.traverse(o => { const m = o as T.Mesh; if (m.geometry) m.geometry.dispose(); }); }
    ISLANDS.forEach(isl => this.islG.add(this.mkIsland(isl)));
    { const st = shoreTex(ISLANDS); (this.wU.sT.value as T.Texture | null)?.dispose(); this.wU.sT.value = st.tex; (this.wU.sB.value as T.Vector4).copy(st.bounds); }
    (this.wU.deepC.value as T.Vector3).set(...g.venue.water);
    this.decor.setVenue(g.venue);
    this.markGame = null; this.arcKey = '';
  }

  /** Ciel : couleurs, brume, soleil, nuages, reflets. */
  private setSky(id: string): void {
    this.skyId = id;
    const P: Record<string, { top: string; hor: string; sun: number[]; sunCol: string; sunI: number; hemi: number; near: number; far: number; cloud: string; cloudOp: number; lo: number[]; hi: number[]; rain: number }> = {
      soleil: { top: '#2569ad', hor: '#c6dbe8', sun: [-0.45, 0.42, -0.78], sunCol: '#fff1d6', sunI: 0.9, hemi: 0.75, near: 2500, far: 14000, cloud: '#ffffff', cloudOp: 1, lo: [0.76, 0.86, 0.92], hi: [0.3, 0.53, 0.78], rain: 0 },
      nuageux: { top: '#56789a', hor: '#c3ced7', sun: [-0.45, 0.5, -0.78], sunCol: '#f2f0ea', sunI: 0.55, hemi: 0.85, near: 2000, far: 11000, cloud: '#e6eaee', cloudOp: 1.5, lo: [0.72, 0.78, 0.83], hi: [0.42, 0.52, 0.62], rain: 0 },
      pluie: { top: '#47525c', hor: '#8e9aa4', sun: [-0.45, 0.6, -0.78], sunCol: '#d9dde0', sunI: 0.28, hemi: 0.8, near: 500, far: 5200, cloud: '#7d8892', cloudOp: 1.8, lo: [0.56, 0.61, 0.66], hi: [0.36, 0.41, 0.46], rain: 1 },
      brume: { top: '#a3b5c1', hor: '#dbe2e6', sun: [-0.45, 0.45, -0.78], sunCol: '#f5f3ee', sunI: 0.45, hemi: 0.9, near: 120, far: 2300, cloud: '#ffffff', cloudOp: 0.3, lo: [0.82, 0.86, 0.88], hi: [0.7, 0.76, 0.8], rain: 0 },
      nuit: { top: '#04081a', hor: '#0b1628', sun: [0.35, 0.5, -0.8], sunCol: '#9fb6e8', sunI: 0.2, hemi: 0.12, near: 400, far: 7000, cloud: '#1b2438', cloudOp: 0.7, lo: [0.06, 0.08, 0.14], hi: [0.02, 0.03, 0.08], rain: 0 },
      couchant: { top: '#283a6e', hor: '#f2a463', sun: [-0.3, 0.07, -0.95], sunCol: '#ffae6b', sunI: 0.95, hemi: 0.5, near: 2200, far: 12500, cloud: '#ffc2a0', cloudOp: 1.2, lo: [0.98, 0.66, 0.45], hi: [0.42, 0.42, 0.62], rain: 0 },
    };
    const p = P[id] ?? P.soleil;
    this.skyTop.set(p.top); this.FOG.set(p.hor); (this.scene.fog as T.Fog).color.set(p.hor);
    this.sunDir.set(p.sun[0], p.sun[1], p.sun[2]).normalize();
    this.sun.color.set(p.sunCol);
    this.sky = { near: p.near, far: p.far, sun: p.sunI, hemi: p.hemi, rain: p.rain };
    this.hemi.color.set(id === 'couchant' ? '#ffd2b0' : id === 'nuit' ? '#5a6f9a' : '#e4f3ff');
    this.night = id === 'nuit';
    this.foamLum.setRGB(...((this.night ? [0.22, 0.28, 0.36] : id === 'pluie' ? [0.7, 0.74, 0.78] : id === 'couchant' ? [1, 0.88, 0.8] : [0.95, 0.97, 1]) as [number, number, number]));
    this.glow.set(this.night ? '#cfdcff' : id === 'couchant' ? '#ffb070' : '#ffe1a6');
    this.amb.intensity = (this.night ? 0.05 : 0.25) * Math.PI;
    this.stars.visible = this.night;
    for (const bm of this.beams) bm.g.visible = this.night;
    for (const c of this.clouds) { (c.sp.material as T.SpriteMaterial).color.set(p.cloud); c.sp.material.opacity = Math.min(1, c.op * p.cloudOp); }
    (this.wU.skyLo.value as T.Vector3).set(p.lo[0], p.lo[1], p.lo[2]); (this.wU.skyHi.value as T.Vector3).set(p.hi[0], p.hi[1], p.hi[2]);
    const pm = new T.PMREMGenerator(this.ren);
    this.scene.environment?.dispose(); this.scene.environment = pm.fromScene(this.envScene, 0.02).texture; pm.dispose();
  }

  /** Pluie (ciel « pluie » ou grain qui passe) : traînées, brume plus dense, lumière plus terne. */
  private updateWeather(g: Game, dt: number): void {
    const cam = this.cam.position, sq = g.wind.squall(cam.x, cam.z, g.t);
    const target = Math.max(this.sky.rain, sq);
    this.rainAmt += (target - this.rainAmt) * Math.min(1, dt * 0.8);
    const r = this.rainAmt, fog = this.scene.fog as T.Fog;
    fog.near = this.sky.near * (1 - 0.75 * r); fog.far = this.sky.far * (1 - 0.6 * r);
    this.sun.intensity = this.sky.sun * Math.PI * (1 - 0.6 * r);
    this.hemi.intensity = this.sky.hemi * Math.PI * (1 - 0.2 * r);
    this.rain.visible = r > 0.05;
    if (this.rain.visible) {
      const P = this.rainPos, n = P.length / 6, wx = -Math.sin(g.wd) * 0.35, wz = Math.cos(g.wd) * 0.35, fall = 28 * dt;
      for (let i = 0; i < n; i++) {
        const o = i * 6; let x = P[o], y = P[o + 1], z = P[o + 2];
        y -= fall; x += wx * fall; z += wz * fall;
        if (y < 0 || Math.abs(x) > 60 || Math.abs(z) > 60) { x = (Math.random() - 0.5) * 120; y = 40 + Math.random() * 20; z = (Math.random() - 0.5) * 120; }
        P[o] = x; P[o + 1] = y; P[o + 2] = z; P[o + 3] = x - wx * 1.5; P[o + 4] = y + 1.6; P[o + 5] = z - wz * 1.5;
      }
      this.rain.position.set(cam.x, cam.y - 25, cam.z);
      this.rain.geometry.attributes.position.needsUpdate = true;
      (this.rain.material as T.LineBasicMaterial).opacity = 0.2 + 0.4 * r;
    }
  }

  private updateGrains(g: Game): void {
    const t = g.t, seen = new Set<number>();
    for (const e of g.wind.events) {
      if (e.kind !== 'grain' || t < e.t0 - 30 || t > e.t0 + e.dur + 10) continue;
      seen.add(e.t0);
      let G = this.grains.get(e.t0);
      if (!G) {
        if (!this.grainTex) {
          const c = document.createElement('canvas'); c.width = 256; c.height = 128; const x = c.getContext('2d')!;
          for (let i = 0; i < 26; i++) { const px = 30 + Math.random() * 196, py = 40 + Math.random() * 50, r = 20 + Math.random() * 40, gr = x.createRadialGradient(px, py, 0, px, py, r); gr.addColorStop(0, 'rgba(255,255,255,.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, 256, 128); }
          this.grainTex = new T.CanvasTexture(c);
        }
        const grp = new T.Group(), clouds: T.Sprite[] = [];
        for (let i = 0; i < 9; i++) {
          const sp = new T.Sprite(new T.SpriteMaterial({ map: this.grainTex, color: '#2e333d', transparent: true, depthWrite: false, fog: false }));
          const a = i / 9 * Math.PI * 2, d = e.r * (0.2 + 0.5 * Math.random()); sp.position.set(Math.cos(a) * d, 420 + Math.random() * 180, Math.sin(a) * d);
          const w = e.r * (1 + Math.random() * 0.8); sp.scale.set(w, w * 0.45, 1); grp.add(sp); clouds.push(sp);
        }
        const shaft = new T.Mesh(new T.CylinderGeometry(e.r * 0.55, e.r * 0.7, 480, 32, 1, true), new T.MeshBasicMaterial({ color: '#5d6670', transparent: true, opacity: 0.2, depthWrite: false, side: T.DoubleSide }));
        shaft.position.y = 240; grp.add(shaft);
        this.scene.add(grp); G = { g: grp, shaft, clouds }; this.grains.set(e.t0, G);
      }
      const c = g.wind.grainCenter(e, Math.max(t, e.t0 - 30));
      const f = Math.max(0, Math.min(1, (t - (e.t0 - 30)) / 40, (e.t0 + e.dur + 10 - t) / 40));
      G.g.position.set(c.x, 0, c.y);
      G.shaft.material.opacity = 0.22 * f; for (const cl of G.clouds) cl.material.opacity = 0.9 * f;
    }
    for (const [k, G] of this.grains) if (!seen.has(k)) { this.scene.remove(G.g); this.grains.delete(k); }
  }

  /** Repères visuels de la prochaine marque (et drapeaux qui flottent). */
  private updateMarkers(g: Game, nm: Game['course']['marks'][number] | null, tm: number): void {
    for (const o of this.marks3) { const fl = o.userData.flag as T.Mesh | undefined; if (fl) { fl.rotation.y = Math.sin(tm * 4 + o.position.x) * 0.35 - g.wd; } }
    const show = !!nm;
    this.beam.visible = this.chevron.visible = show;
    for (const a of this.arcArrows) a.visible = show;
    if (!nm) return;
    const isl = nm.island != null, base = isl ? nm.wp[1] : nm;
    this.beam.position.set(base.x, 70, base.y); this.beam.material.uniforms.t.value = tm;
    this.chevron.position.set(base.x, (isl ? 60 : 22) + Math.sin(tm * 2.5) * 1.5, base.y); this.chevron.rotation.y = tm * 1.5;
    this.chevron.scale.setScalar(isl ? 4 : 1);
    // arc de contournement : approche → extérieur → sortie, dans le sens où il faut tourner
    const key = g.course.id + ':' + nm.name + nm.x;
    if (key !== this.arcKey) {
      this.arcKey = key; this.arcPts = [];
      const R = isl ? Math.hypot(nm.wp[1].x - nm.x, nm.wp[1].y - nm.y) : 40;
      const ang = nm.wp.map(w => Math.atan2(w.y - nm.y, w.x - nm.x));
      const d1 = norm(ang[1] - ang[0]), d2 = norm(ang[2] - ang[1]), total = d1 + d2, n = this.arcArrows.length;
      for (let i = 0; i < n; i++) {
        const f = (i + 0.5) / n * total, a = ang[0] + f, dir = Math.sign(total) || 1;
        const x = nm.x + Math.cos(a) * R, z = nm.y + Math.sin(a) * R;
        const tx = -Math.sin(a) * dir, tz = Math.cos(a) * dir; // tangente dans le sens du contournement
        this.arcPts.push({ x, z, h: Math.atan2(tx, -tz) });
      }
    }
    const sc = isl ? 7 : 2.4;
    this.arcArrows.forEach((m, i) => {
      const p = this.arcPts[i]; m.position.set(p.x, this.wh(p.x, p.z) * 0.8 + 0.5, p.z); m.rotation.y = -p.h; m.scale.setScalar(sc);
      const ph = ((tm * 0.9 - i / this.arcArrows.length) % 1 + 1) % 1;
      m.material.opacity = 0.25 + 0.75 * Math.pow(1 - ph, 3);
    });
  }

  /** Projection monde → écran (pixels CSS), pour les marqueurs de l'interface. */
  project(x: number, y: number, z: number, w: number, h: number): { x: number; y: number; behind: boolean } {
    const v = this.projV.set(x, y, z).project(this.cam);
    return { x: (v.x + 1) / 2 * w, y: (1 - v.y) / 2 * h, behind: v.z > 1 };
  }

  /** Plan TV en cours. */
  private tv = { shot: '', t: 0, subj: -1, p: new T.Vector3(), a: 0 };
  /** Le dernier plan TV, pour l'afficher (« Caméra hélico »…). */
  tvLabel = '';

  /**
   * Caméra TV : plans automatiques comme une retransmission, avec un changement de plan toutes les 5 à 8 s
   * (hélicoptère, caméra posée sur l'eau, travelling latéral, tête de mât, caméra embarquée).
   */
  private tvCam(me: Boat, mr: Rec, dt: number, kn: number, tm: number): void {
    const cam = this.cam, tv = this.tv;
    tv.t -= dt;
    const fx = Math.sin(me.h), fz = -Math.cos(me.h), sx = -fz, sz = fx;
    if (tv.t <= 0 || tv.subj !== me.id) {
      const shots = ['heli', 'water', 'side', 'mast', 'stern', 'heli', 'water'].filter(x => x !== tv.shot);
      tv.shot = shots[Math.floor(Math.random() * shots.length)];
      tv.t = 5 + Math.random() * 3; tv.subj = me.id; tv.a = Math.random() * Math.PI * 2;
      const side = Math.random() < 0.5 ? 1 : -1;
      // caméra posée sur l'eau, devant le bateau : il passe devant elle
      tv.p.set(me.x + fx * (40 + kn * 2.2) + sx * side * 16, 1.6, me.y + fz * (40 + kn * 2.2) + sz * side * 16);
      tv.a = side;
      this.tvLabel = ({ heli: 'Caméra hélico', water: 'Caméra au ras de l\'eau', side: 'Travelling', mast: 'Caméra tête de mât', stern: 'Caméra embarquée' } as Record<string, string>)[tv.shot];
    }
    const look = this.tmp2.set(me.x, 6, me.y);
    switch (tv.shot) {
      case 'heli': {
        tv.a += dt * 0.12;
        cam.position.set(me.x + Math.cos(tv.a) * 95, 38 + Math.sin(tm * 0.3) * 3, me.y + Math.sin(tv.a) * 95);
        cam.lookAt(look); this.setFov(36, 1); break;
      }
      case 'water': {
        cam.position.copy(tv.p); cam.position.y = 1.2 + this.wh(tv.p.x, tv.p.z) * 0.8;
        cam.lookAt(look.set(me.x, 7, me.y)); this.setFov(clamp(28 + Math.hypot(me.x - tv.p.x, me.y - tv.p.z) * 0.25, 28, 60), 1); break;
      }
      case 'side': {
        const tx = me.x + sx * tv.a * 30 - fx * 6, tz = me.y + sz * tv.a * 30 - fz * 6;
        cam.position.lerp(this.tmp.set(tx, 4.5, tz), Math.min(1, dt * 2)); if (cam.position.distanceTo(this.tmp) > 60) cam.position.copy(this.tmp);
        cam.lookAt(look.set(me.x + fx * 3, 5, me.y + fz * 3)); this.setFov(45, 1); break;
      }
      case 'mast': {
        mr.yaw.updateMatrixWorld(true);
        cam.position.copy(mr.roll.localToWorld(this.tmp.set(0.6, mr.geo.DECK + mr.geo.mastTop - 2, mr.geo.MAST_Z + 1.2)));
        cam.lookAt(mr.roll.localToWorld(look.set(0, 0.5, mr.geo.HZ(0.8)))); this.setFov(62, 1); break;
      }
      default: { // embarquée, derrière le skipper
        mr.yaw.updateMatrixWorld(true);
        cam.position.copy(mr.roll.localToWorld(this.tmp.set(0.4, mr.geo.deckY(0.99, 0) + 2.6 * mr.geo.L / 18.28 + 0.4, mr.geo.HZ(1) + 1.4 * mr.geo.L / 18.28)));
        cam.lookAt(mr.roll.localToWorld(look.set(0, 5 * mr.geo.L / 18.28, mr.geo.HZ(0.35)))); this.setFov(68, 1); break;
      }
    }
  }
  private tmp2 = new T.Vector3();

  private setFov(target: number, dt: number): void {
    const f = this.lastFov ? this.lastFov + (target - this.lastFov) * Math.min(1, dt * 2) : target;
    if (Math.abs(f - this.cam.fov) > 0.05) { this.cam.fov = f; this.cam.updateProjectionMatrix(); }
    this.lastFov = f;
  }

  /** Écume immobile sur l'eau, recyclée devant le bateau quand elle passe derrière. */
  private moveFlecks(me: Boat, dt: number): void {
    const F = this.flecks, xz = this.fleckXZ, R = 140, fx = Math.sin(me.h), fz = -Math.cos(me.h);
    for (let i = 0; i < F.n; i++) {
      let x = xz[i * 2], z = xz[i * 2 + 1];
      const dx = x - me.x, dz = z - me.y;
      if (dx * dx + dz * dz > R * R) {
        // réapparaît au hasard, plutôt devant
        const a = Math.random() * TAU, r = (0.15 + 0.85 * Math.sqrt(Math.random())) * R;
        x = me.x + Math.cos(a) * r; z = me.y + Math.sin(a) * r;
        if ((x - me.x) * fx + (z - me.y) * fz < -20 && Math.random() < 0.7) { x = me.x + fx * r * 0.9 + Math.cos(a) * 30; z = me.y + fz * r * 0.9 + Math.sin(a) * 30; }
        xz[i * 2] = x; xz[i * 2 + 1] = z;
        F.age[i] = Math.random() * 2;
      }
      F.pos[i * 3] = x; F.pos[i * 3 + 1] = this.wh(x, z) * 0.8 + 0.05; F.pos[i * 3 + 2] = z;
    }
    void dt;
    F.g.setDrawRange(0, F.n); F.g.attributes.position.needsUpdate = true; F.g.attributes.age.needsUpdate = true;
  }
}
