import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type {
  CameraPreset,
  GuitarFinish,
  GuitarStringNumber,
  GuitarTab,
} from '../types/tab';
import {
  ActiveGuitarNote,
  PlaybackSnapshot,
  computeFingerTargetDistance,
  computeFretDistance,
} from '../utils/musicTheory';
import { GuitaristRig, STAGE_FLOOR_Y } from './GuitaristRig';

const NUT_X = -2.2;
const BRIDGE_X = 4.3;
const SCALE_LENGTH = BRIDGE_X - NUT_X; // 6.5
const FRET_COUNT = 20;
const STRING_Z = 0.145;
const FRETBOARD_Z = 0.085;

// String Y coordinates inside guitarRoot (string 6 = top/+Y, string 1 = bottom/-Y)
function getStringYAtX(stringNum: GuitarStringNumber, x: number): number {
  const t = THREE.MathUtils.clamp((x - NUT_X) / SCALE_LENGTH, 0, 1);
  const halfSpanNut = 0.17;
  const halfSpanBridge = 0.24;
  const halfSpan = THREE.MathUtils.lerp(halfSpanNut, halfSpanBridge, t);
  // string 6 -> +1, string 1 -> -1
  const norm = ((stringNum - 1) / 5) * 2 - 1;
  return norm * halfSpan;
}

// Reusable scratch math objects (Zero GC in render loop)
const _vec3A = new THREE.Vector3();
const _vec3B = new THREE.Vector3();
const _leftWristWorld = new THREE.Vector3();
const _rightWristWorld = new THREE.Vector3();
const _colorA = new THREE.Color();

interface CameraTargetPose {
  position: THREE.Vector3;
  target: THREE.Vector3;
}

const CAMERA_POSES: Record<CameraPreset, CameraTargetPose> = {
  overview: {
    position: new THREE.Vector3(1.05, 0.78, 5.75),
    target: new THREE.Vector3(1.05, -0.04, -0.30),
  },
  fretboard: {
    position: new THREE.Vector3(-0.55, 0.72, 1.98),
    target: new THREE.Vector3(-0.18, -0.05, 0.10),
  },
  picking: {
    position: new THREE.Vector3(3.05, 0.78, 1.82),
    target: new THREE.Vector3(2.48, -0.05, 0.10),
  },
  firstPerson: {
    position: new THREE.Vector3(0.95, 1.95, 1.55),
    target: new THREE.Vector3(0.55, -0.08, 0.08),
  },
};

interface FinishPalette {
  topBase: string;
  topGrain: string;
  topEdge: string;
  backWood: string;
  neckWood: string;
  fretboard: string;
  roughnessTop: number;
}

const FINISH_PALETTES: Record<GuitarFinish, FinishPalette> = {
  spruce: {
    topBase: '#c6843c',
    topGrain: '#9e5e22',
    topEdge: '#733e14',
    backWood: '#522512',
    neckWood: '#633018',
    fretboard: '#170e0a',
    roughnessTop: 0.28,
  },
  ebony: {
    topBase: '#1d1e22',
    topGrain: '#121316',
    topEdge: '#0b0c0e',
    backWood: '#16171b',
    neckWood: '#202126',
    fretboard: '#101013',
    roughnessTop: 0.16,
  },
  sunburst: {
    topBase: '#c95c1e',
    topGrain: '#7e2a0c',
    topEdge: '#210b05',
    backWood: '#3a160c',
    neckWood: '#4a1f12',
    fretboard: '#160d09',
    roughnessTop: 0.19,
  },
};

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

function createWoodTexture(
  baseHex: string,
  grainHex: string,
  edgeHex: string,
  radialSunburst = false,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 512, 512);

  // Fine organic wood grain lines
  for (let i = 0; i < 180; i++) {
    const y = (i / 180) * 512;
    ctx.strokeStyle = grainHex;
    ctx.globalAlpha = 0.08 + (i % 5) * 0.03;
    ctx.lineWidth = 1 + (i % 3) * 0.8;
    ctx.beginPath();
    ctx.moveTo(0, y);
    for (let x = 0; x <= 512; x += 32) {
      const wave = Math.sin(x * 0.015 + i * 0.4) * 3.5;
      ctx.lineTo(x, y + wave);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  if (radialSunburst) {
    const grad = ctx.createRadialGradient(290, 256, 60, 256, 256, 270);
    grad.addColorStop(0, 'rgba(245, 166, 56, 0.35)');
    grad.addColorStop(0.55, 'rgba(180, 62, 14, 0.25)');
    grad.addColorStop(1, edgeHex);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

interface FingerRig {
  fingerNumber: 1 | 2 | 3 | 4;
  root: THREE.Group;
  proximal: THREE.Group;
  distal: THREE.Group;
  tipMesh: THREE.Mesh;
  tipMat: THREE.MeshStandardMaterial;
  currentPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  pressAmount: number;
}

interface StringVisual {
  stringNum: GuitarStringNumber;
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  basePositions: Float32Array;
  glowMesh: THREE.Mesh;
  glowGeometry: THREE.BufferGeometry;
  glowMaterial: THREE.MeshBasicMaterial;
  baseGlowPositions: Float32Array;
  radius: number;
  vibrationPhase: number;
  vibrationAmp: number;
  fretHoldX: number;
}

export class GuitarSceneManager {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private isSoftwareGl: boolean;

  private guitarRoot = new THREE.Group();
  private topSoundboardMat!: THREE.MeshPhysicalMaterial;
  private backSidesMat!: THREE.MeshStandardMaterial;
  private neckMat!: THREE.MeshStandardMaterial;
  private fretboardMat!: THREE.MeshStandardMaterial;

  private strings: StringVisual[] = [];
  private pluckFlashRing!: THREE.Mesh;
  private pluckFlashMat!: THREE.MeshBasicMaterial;
  private fretMarkerPool: Array<{
    ring: THREE.Mesh;
    dot: THREE.Mesh;
    mat: THREE.MeshStandardMaterial;
  }> = [];
  private highwayPool: Array<{
    mesh: THREE.Mesh;
    mat: THREE.MeshStandardMaterial;
  }> = [];
  private capoGroup = new THREE.Group();

  // Left (fretting) & Right (picking) articulated hands + 3D Guitarist Rig
  private leftHandRoot = new THREE.Group();
  private leftPalmGroup = new THREE.Group();
  private leftWristAnchor = new THREE.Object3D();
  private leftFingers: FingerRig[] = [];
  private leftHandX = -1.6;
  private leftHandTargetX = -1.6;

  private rightHandRoot = new THREE.Group();
  private rightPickPivot = new THREE.Group();
  private rightWristAnchor = new THREE.Object3D();
  private rightStandaloneForearm!: THREE.Mesh;
  private rightHandY = 0;
  private rightHandTargetY = 0;
  private rightPluckPulse = 0;

  private guitaristRig!: GuitaristRig;
  private guitarStandGroup = new THREE.Group();
  private showPerformer = true;
  private currentTempo = 96;
  private currentAnchorFret = 1;

  // Camera & render pacing state
  private currentPreset: CameraPreset = 'overview';
  private cameraAnimating = false;
  private desiredCamPos = CAMERA_POSES.overview.position.clone();
  private desiredCamTarget = CAMERA_POSES.overview.target.clone();
  private showHighway = true;
  private isPlaying = false;
  private currentCapo = 0;

  private frameId = 0;
  private animLoopActive = false;
  private renderReqId = 0;
  private afterDrawTimerId = 0;
  private disposed = false;
  private renderBusy = false;
  private renderDirty = false;
  private lastTimeMs = performance.now();
  private latestSnapshot: PlaybackSnapshot | null = null;
  private onContextLostCb?: () => void;

  constructor(container: HTMLElement, onContextLost?: () => void) {
    this.container = container;
    this.onContextLostCb = onContextLost;
    this.isSoftwareGl = detectSoftwareWebGL();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true, // Needed for instant video export & crisp captures
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2),
    );
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const width = Math.max(320, container.clientWidth);
    const height = Math.max(240, container.clientHeight);
    this.renderer.setSize(width, height);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';

    container.appendChild(this.renderer.domElement);

    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#141210');
    this.scene.fog = new THREE.FogExp2('#141210', 0.042);

    // Studio reflection environment on every device
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const aspect = width / height;
    this.camera = new THREE.PerspectiveCamera(aspect < 1.25 ? 48 : 40, aspect, 0.1, 60);
    this.camera.position.copy(CAMERA_POSES.overview.position);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.copy(CAMERA_POSES.overview.target);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 1.6;
    this.controls.maxDistance = 12;
    this.controls.maxPolarAngle = Math.PI * 0.78;
    this.controls.addEventListener('start', () => {
      this.cameraAnimating = false;
    });
    this.controls.addEventListener('change', () => {
      if (!this.isPlaying && !this.cameraAnimating) {
        this.requestRender();
      }
    });

    this.buildLightingAndStage();
    this.buildAcousticGuitar('spruce');
    this.buildArticulatedHands();
    this.buildNoteMarkersAndHighway();

    this.guitaristRig = new GuitaristRig(this.isSoftwareGl);
    this.scene.add(this.guitaristRig.root);

    this.scene.add(this.guitarRoot);
    this.guitarRoot.scale.setScalar(0.75);
    this.guitarRoot.rotation.set(-0.20, 0.04, 0.04);
    this.guitarRoot.position.set(0.35, -0.08, 0.05);

    // Sync initial performer pose with guitar before first render
    this.setShowPerformer(true);
    this.stepSimulation(0.016);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    window.addEventListener('resize', this.handleResize);
    this.requestRender();
  }

  private handleContextLost = (e: Event) => {
    e.preventDefault();
    this.stopLoop();
    this.onContextLostCb?.();
  };

  public getCanvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  public getSoftwareGlFlag(): boolean {
    return this.isSoftwareGl;
  }

  private buildLightingAndStage() {
    // Cool sky / warm wood ground bounce fill
    const hemi = new THREE.HemisphereLight(0xdce8ff, 0x3b2718, 0.65);
    this.scene.add(hemi);

    // Warm key directional light
    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.1);
    keyLight.position.set(3.5, 6.0, 5.5);
    keyLight.castShadow = !this.isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 18;
    const d = 5.5;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    this.scene.add(keyLight);

    // Cool rim light separating guitar silhouette from dark studio backdrop
    const rimLight = new THREE.DirectionalLight(0x9bc4ff, 0.95);
    rimLight.position.set(-4.5, 2.5, -4.0);
    this.scene.add(rimLight);

    // Warm soundhole & picking-hand spotlight accent
    const warmAccent = new THREE.PointLight(0xffbe73, 1.5, 9, 2);
    warmAccent.position.set(2.5, 1.05, 2.2);
    this.scene.add(warmAccent);

    // Crisp fretboard & fretting-finger fill light so fingers and strings pop cleanly
    const fretAccent = new THREE.PointLight(0xfff1dc, 1.25, 8, 2);
    fretAccent.position.set(-0.3, 0.95, 2.0);
    this.scene.add(fretAccent);

    // Stage floor, subtle acoustic studio rug, and performer contact shadow
    const floorGeo = new THREE.CircleGeometry(18, 48);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x171411,
      roughness: 0.88,
      metalness: 0.05,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = STAGE_FLOOR_Y;
    floor.receiveShadow = !this.isSoftwareGl;
    this.scene.add(floor);

    const rugGeo = new THREE.CircleGeometry(3.5, 40);
    const rugMat = new THREE.MeshStandardMaterial({
      color: 0x221c17,
      roughness: 0.94,
      metalness: 0.02,
    });
    const stageRug = new THREE.Mesh(rugGeo, rugMat);
    stageRug.rotation.x = -Math.PI / 2;
    stageRug.position.set(1.65, STAGE_FLOOR_Y + 0.012, -0.75);
    stageRug.scale.set(1.25, 0.88, 1);
    stageRug.receiveShadow = !this.isSoftwareGl;
    this.scene.add(stageRug);

    const shadowGeo = new THREE.CircleGeometry(3.8, 32);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x050403,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.set(1.7, STAGE_FLOOR_Y + 0.022, -0.75);
    contactShadow.scale.set(1.25, 0.72, 1);
    this.scene.add(contactShadow);

    // Optional solo guitar cradle stand (visible only when 3D performer is toggled off)
    const standMat = new THREE.MeshStandardMaterial({
      color: 0x2a2724,
      metalness: 0.72,
      roughness: 0.35,
    });
    const standBase = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.05, 0.06, 28), standMat);
    standBase.position.set(1.6, STAGE_FLOOR_Y + 0.03, -0.35);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 1.45, 16), standMat);
    post.position.set(1.6, STAGE_FLOOR_Y + 0.75, -0.45);
    this.guitarStandGroup.add(standBase, post);
    this.guitarStandGroup.visible = false;
    this.scene.add(this.guitarStandGroup);
  }

  private buildAcousticGuitar(finish: GuitarFinish) {
    const palette = FINISH_PALETTES[finish];
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    const topTex = createWoodTexture(
      palette.topBase,
      palette.topGrain,
      palette.topEdge,
      finish === 'sunburst',
    );
    topTex.anisotropy = maxAniso;

    const backTex = createWoodTexture(palette.backWood, '#1a0c06', palette.backWood);
    backTex.anisotropy = maxAniso;

    const fbTex = createWoodTexture(palette.fretboard, '#100a07', palette.fretboard);
    fbTex.anisotropy = maxAniso;

    this.topSoundboardMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: topTex,
      roughness: palette.roughnessTop,
      metalness: 0.04,
      clearcoat: 0.9,
      clearcoatRoughness: 0.14,
    });

    this.backSidesMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: backTex,
      roughness: 0.34,
      metalness: 0.05,
    });

    this.neckMat = new THREE.MeshStandardMaterial({
      color: palette.neckWood,
      roughness: 0.52,
      metalness: 0.04,
    });

    this.fretboardMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: fbTex,
      roughness: 0.56,
      metalness: 0.03,
    });

    // 1. Acoustic dreadnought/auditorium body silhouette centered around x = 1.05..5.25
    const bodyShape = new THREE.Shape();
    bodyShape.moveTo(1.05, 0.36);
    bodyShape.bezierCurveTo(1.3, 1.05, 2.0, 1.25, 2.48, 0.96);
    bodyShape.bezierCurveTo(2.78, 0.78, 3.02, 0.8, 3.35, 1.15);
    bodyShape.bezierCurveTo(3.95, 1.62, 5.15, 1.48, 5.25, 0.0);
    bodyShape.bezierCurveTo(5.15, -1.48, 3.95, -1.62, 3.35, -1.15);
    bodyShape.bezierCurveTo(3.02, -0.8, 2.78, -0.78, 2.48, -0.96);
    bodyShape.bezierCurveTo(2.0, -1.25, 1.3, -1.05, 1.05, -0.36);
    bodyShape.closePath();

    // Soundhole cutout at x = 2.85, y = 0
    const soundHolePath = new THREE.Path();
    soundHolePath.absarc(2.85, 0, 0.52, 0, Math.PI * 2, true);
    bodyShape.holes.push(soundHolePath);

    // Top Soundboard slab
    const topGeo = new THREE.ExtrudeGeometry(bodyShape, {
      depth: 0.05,
      bevelEnabled: true,
      bevelSegments: 3,
      steps: 1,
      bevelSize: 0.025,
      bevelThickness: 0.02,
      curveSegments: 28,
    });
    const topMesh = new THREE.Mesh(topGeo, this.topSoundboardMat);
    topMesh.position.z = -0.04;
    topMesh.castShadow = !this.isSoftwareGl;
    topMesh.receiveShadow = !this.isSoftwareGl;
    this.guitarRoot.add(topMesh);

    // Back & Sides solid mahogany body chamber (without soundhole)
    const chamberShape = new THREE.Shape();
    chamberShape.moveTo(1.05, 0.36);
    chamberShape.bezierCurveTo(1.3, 1.05, 2.0, 1.25, 2.48, 0.96);
    chamberShape.bezierCurveTo(2.78, 0.78, 3.02, 0.8, 3.35, 1.15);
    chamberShape.bezierCurveTo(3.95, 1.62, 5.15, 1.48, 5.25, 0.0);
    chamberShape.bezierCurveTo(5.15, -1.48, 3.95, -1.62, 3.35, -1.15);
    chamberShape.bezierCurveTo(3.02, -0.8, 2.78, -0.78, 2.48, -0.96);
    chamberShape.bezierCurveTo(2.0, -1.25, 1.3, -1.05, 1.05, -0.36);
    chamberShape.closePath();

    const chamberGeo = new THREE.ExtrudeGeometry(chamberShape, {
      depth: 0.64,
      bevelEnabled: true,
      bevelSegments: 2,
      steps: 1,
      bevelSize: 0.02,
      bevelThickness: 0.02,
      curveSegments: 24,
    });
    const chamberMesh = new THREE.Mesh(chamberGeo, this.backSidesMat);
    chamberMesh.position.z = -0.7;
    chamberMesh.castShadow = !this.isSoftwareGl;
    this.guitarRoot.add(chamberMesh);

    // Dark recessed acoustic cavity floor inside soundhole
    const cavityMat = new THREE.MeshStandardMaterial({
      color: 0x0b0705,
      roughness: 0.96,
      metalness: 0,
    });
    const cavityDisc = new THREE.Mesh(new THREE.CircleGeometry(0.55, 28), cavityMat);
    cavityDisc.position.set(2.85, 0, -0.025);
    this.guitarRoot.add(cavityDisc);

    // Rosette concentric inlay rings around soundhole
    const rosetteOuter = new THREE.Mesh(
      new THREE.RingGeometry(0.55, 0.61, 40),
      new THREE.MeshStandardMaterial({ color: 0xe7c89a, roughness: 0.4, metalness: 0.1 }),
    );
    rosetteOuter.position.set(2.85, 0, 0.032);
    this.guitarRoot.add(rosetteOuter);

    const rosetteInner = new THREE.Mesh(
      new THREE.RingGeometry(0.515, 0.54, 40),
      new THREE.MeshStandardMaterial({ color: 0x26160e, roughness: 0.5 }),
    );
    rosetteInner.position.set(2.85, 0, 0.033);
    this.guitarRoot.add(rosetteInner);

    // Tortoise/dark pickguard below soundhole
    const guardShape = new THREE.Shape();
    guardShape.moveTo(2.65, -0.58);
    guardShape.quadraticCurveTo(3.2, -0.52, 3.65, -0.82);
    guardShape.quadraticCurveTo(3.4, -1.16, 2.75, -0.96);
    guardShape.quadraticCurveTo(2.45, -0.75, 2.65, -0.58);
    const guardGeo = new THREE.ExtrudeGeometry(guardShape, { depth: 0.012, bevelEnabled: false });
    const guardMat = new THREE.MeshPhysicalMaterial({
      color: 0x3b170e,
      roughness: 0.16,
      clearcoat: 0.9,
    });
    const guardMesh = new THREE.Mesh(guardGeo, guardMat);
    guardMesh.position.z = 0.031;
    this.guitarRoot.add(guardMesh);

    // 2. Bridge + Bone Saddle + 6 Bridge Pins
    const bridgeGeo = new THREE.BoxGeometry(0.42, 0.72, 0.09);
    const bridgeMat = new THREE.MeshStandardMaterial({ color: 0x24150f, roughness: 0.45 });
    const bridge = new THREE.Mesh(bridgeGeo, bridgeMat);
    bridge.position.set(BRIDGE_X + 0.08, 0, 0.065);
    this.guitarRoot.add(bridge);

    const saddleMat = new THREE.MeshStandardMaterial({ color: 0xf5efe4, roughness: 0.28 });
    const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.56, 0.055), saddleMat);
    saddle.position.set(BRIDGE_X, 0, 0.125);
    this.guitarRoot.add(saddle);

    const pinGeo = new THREE.SphereGeometry(0.022, 10, 10);
    for (let s = 1; s <= 6; s++) {
      const pin = new THREE.Mesh(pinGeo, saddleMat);
      pin.position.set(
        BRIDGE_X + 0.16,
        getStringYAtX(s as GuitarStringNumber, BRIDGE_X),
        0.115,
      );
      this.guitarRoot.add(pin);
    }

    // 3. Neck & Tapered Rosewood Fretboard (from NUT_X = -2.2 to body join x = 1.85)
    const fbStart = NUT_X;
    const fbEnd = 1.95;
    const fbShape = new THREE.Shape();
    fbShape.moveTo(fbStart, 0.21);
    fbShape.lineTo(fbEnd, 0.28);
    fbShape.lineTo(fbEnd, -0.28);
    fbShape.lineTo(fbStart, -0.21);
    fbShape.closePath();

    const fbGeo = new THREE.ExtrudeGeometry(fbShape, {
      depth: 0.055,
      bevelEnabled: true,
      bevelSegments: 2,
      bevelSize: 0.008,
      bevelThickness: 0.008,
    });
    const fretboard = new THREE.Mesh(fbGeo, this.fretboardMat);
    fretboard.position.z = 0.03;
    fretboard.receiveShadow = !this.isSoftwareGl;
    this.guitarRoot.add(fretboard);

    // Neck shaft underneath fretboard (rounded mahogany C-profile strictly at z <= 0.035)
    const neckLen = 1.15 - NUT_X; // from nut to body join
    const neckGeo = new THREE.CylinderGeometry(
      0.265,
      0.21,
      neckLen,
      18,
      1,
      false,
      Math.PI / 2,
      Math.PI,
    );
    neckGeo.rotateZ(-Math.PI / 2);
    const neck = new THREE.Mesh(neckGeo, this.neckMat);
    neck.position.set(NUT_X + neckLen / 2, 0, 0.035);
    neck.scale.set(1, 1, 0.68);
    this.guitarRoot.add(neck);

    // 4. Bone Nut & 20 Nickel-Silver Fret Wires + Pearl Inlay Dots
    const nut = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.44, 0.065), saddleMat);
    nut.position.set(NUT_X, 0, 0.11);
    this.guitarRoot.add(nut);

    const fretMat = new THREE.MeshStandardMaterial({
      color: 0xd9dee4,
      metalness: 0.92,
      roughness: 0.18,
    });

    for (let f = 1; f <= FRET_COUNT; f++) {
      const fx = NUT_X + computeFretDistance(SCALE_LENGTH, f);
      const t = THREE.MathUtils.clamp((fx - NUT_X) / (fbEnd - NUT_X), 0, 1);
      const fretWidth = THREE.MathUtils.lerp(0.42, 0.56, t);
      const wireGeo = new THREE.CylinderGeometry(0.011, 0.011, fretWidth, 10);
      const wire = new THREE.Mesh(wireGeo, fretMat);
      wire.position.set(fx, 0, FRETBOARD_Z + 0.01);
      this.guitarRoot.add(wire);
    }

    // Mother-of-pearl inlay dots
    const inlayMat = new THREE.MeshStandardMaterial({
      color: 0xf4eee6,
      metalness: 0.25,
      roughness: 0.2,
    });
    const inlayFrets = [3, 5, 7, 9, 12, 15, 17, 19];
    const dotGeo = new THREE.CircleGeometry(0.026, 16);
    for (const f of inlayFrets) {
      const midX = NUT_X + computeFingerTargetDistance(SCALE_LENGTH, f);
      if (f === 12) {
        const d1 = new THREE.Mesh(dotGeo, inlayMat);
        d1.position.set(midX, 0.1, FRETBOARD_Z + 0.008);
        const d2 = new THREE.Mesh(dotGeo, inlayMat);
        d2.position.set(midX, -0.1, FRETBOARD_Z + 0.008);
        this.guitarRoot.add(d1, d2);
      } else {
        const d = new THREE.Mesh(dotGeo, inlayMat);
        d.position.set(midX, 0, FRETBOARD_Z + 0.008);
        this.guitarRoot.add(d);
      }
    }

    // 5. Sculpted Headstock + 6 Chrome Tuning Pegs
    const headGroup = new THREE.Group();
    headGroup.position.set(NUT_X, 0, 0.03);
    headGroup.rotation.y = -0.16; // Classic 9° headstock tilt back

    const headShape = new THREE.Shape();
    headShape.moveTo(0, 0.2);
    headShape.lineTo(-0.35, 0.28);
    headShape.lineTo(-1.18, 0.26);
    headShape.quadraticCurveTo(-1.26, 0, -1.18, -0.26);
    headShape.lineTo(-0.35, -0.28);
    headShape.lineTo(0, -0.2);
    headShape.closePath();

    const headMesh = new THREE.Mesh(
      new THREE.ExtrudeGeometry(headShape, {
        depth: 0.08,
        bevelEnabled: true,
        bevelSegments: 2,
        bevelSize: 0.01,
        bevelThickness: 0.01,
      }),
      this.neckMat,
    );
    headMesh.position.z = -0.05;
    headGroup.add(headMesh);

    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xe3e8ee,
      metalness: 0.94,
      roughness: 0.14,
    });
    const postGeo = new THREE.CylinderGeometry(0.02, 0.02, 0.13, 12);
    postGeo.rotateX(Math.PI / 2);
    const knobGeo = new THREE.BoxGeometry(0.08, 0.12, 0.04);

    for (let i = 0; i < 3; i++) {
      const px = -0.34 - i * 0.31;
      for (const side of [1, -1]) {
        const post = new THREE.Mesh(postGeo, chromeMat);
        post.position.set(px, side * 0.14, 0.05);
        headGroup.add(post);

        const shaft = new THREE.Mesh(
          new THREE.CylinderGeometry(0.012, 0.012, 0.14, 8),
          chromeMat,
        );
        shaft.position.set(px, side * 0.28, -0.01);
        headGroup.add(shaft);

        const knob = new THREE.Mesh(knobGeo, chromeMat);
        knob.position.set(px, side * 0.36, -0.01);
        headGroup.add(knob);
      }
    }
    this.guitarRoot.add(headGroup);

    // 6. Trigger Capo Clamp Group (hidden unless capo > 0)
    const capoMetalMat = new THREE.MeshStandardMaterial({
      color: 0x2c313a,
      metalness: 0.88,
      roughness: 0.22,
    });
    const capoBar = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.024, 0.5, 6, 12),
      capoMetalMat,
    );
    capoBar.position.set(0, 0, STRING_Z + 0.026);
    const capoPad = new THREE.Mesh(
      new THREE.BoxGeometry(0.038, 0.5, 0.02),
      new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.55 }),
    );
    capoPad.position.set(0, 0, STRING_Z + 0.002);
    const capoSpine = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.02, 0.14, 4, 8),
      capoMetalMat,
    );
    capoSpine.rotation.x = Math.PI / 2;
    capoSpine.position.set(0, -0.27, STRING_Z - 0.05);
    const capoLever = new THREE.Mesh(
      new THREE.BoxGeometry(0.03, 0.16, 0.045),
      capoMetalMat,
    );
    capoLever.position.set(0.04, -0.34, STRING_Z - 0.09);
    capoLever.rotation.z = -0.35;
    this.capoGroup.add(capoBar, capoPad, capoSpine, capoLever);
    this.capoGroup.visible = false;
    this.guitarRoot.add(this.capoGroup);

    // 7. 6 High-Contrast Dynamic Vibrating Strings + Active Glow Halos (24 segments each)
    const segments = 24;
    for (let s = 1; s <= 6; s++) {
      const stringNum = s as GuitarStringNumber;
      const isWound = stringNum >= 4;
      const radius = 0.0115 + (stringNum - 1) * 0.0028;
      const mat = new THREE.MeshStandardMaterial({
        color: isWound ? 0xf2b463 : 0xf8fafc,
        metalness: isWound ? 0.68 : 0.72,
        roughness: isWound ? 0.28 : 0.18,
        emissive: new THREE.Color(0x000000),
        emissiveIntensity: 0,
      });

      const curvePoints: THREE.Vector3[] = [];
      for (let i = 0; i <= segments; i++) {
        const u = i / segments;
        const x = THREE.MathUtils.lerp(NUT_X, BRIDGE_X, u);
        curvePoints.push(new THREE.Vector3(x, getStringYAtX(stringNum, x), STRING_Z));
      }
      const curve = new THREE.CatmullRomCurve3(curvePoints);
      const geo = new THREE.TubeGeometry(curve, segments, radius, 6, false);
      const basePositions = new Float32Array(
        (geo.attributes.position.array as Float32Array).slice(),
      );

      const mesh = new THREE.Mesh(geo, mat);
      this.guitarRoot.add(mesh);

      // Outer translucent aura sleeve sharing exact curve & vibrating in sync when plucked
      const glowGeo = new THREE.TubeGeometry(curve, segments, radius * 1.72, 6, false);
      const baseGlowPositions = new Float32Array(
        (glowGeo.attributes.position.array as Float32Array).slice(),
      );
      const glowMat = new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const glowMesh = new THREE.Mesh(glowGeo, glowMat);
      glowMesh.visible = false;
      this.guitarRoot.add(glowMesh);

      this.strings.push({
        stringNum,
        mesh,
        geometry: geo,
        material: mat,
        basePositions,
        glowMesh,
        glowGeometry: glowGeo,
        glowMaterial: glowMat,
        baseGlowPositions,
        radius,
        vibrationPhase: 0,
        vibrationAmp: 0,
        fretHoldX: NUT_X,
      });
    }

    // Transient soundhole pluck flash ring
    this.pluckFlashMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.pluckFlashRing = new THREE.Mesh(
      new THREE.RingGeometry(0.05, 0.095, 24),
      this.pluckFlashMat,
    );
    this.pluckFlashRing.position.set(3.38, 0, STRING_Z + 0.02);
    this.pluckFlashRing.visible = false;
    this.guitarRoot.add(this.pluckFlashRing);
  }

  private buildArticulatedHands() {
    const mannequinMat = new THREE.MeshStandardMaterial({
      color: 0xdcb491,
      roughness: 0.48,
      metalness: 0.04,
    });
    const palmMat = new THREE.MeshStandardMaterial({
      color: 0xc29874,
      roughness: 0.52,
      metalness: 0.04,
    });
    const jointMat = new THREE.MeshStandardMaterial({
      color: 0xa67c5a,
      roughness: 0.45,
      metalness: 0.08,
    });

    // --- LEFT HAND (Fretting Hand tucked ergonomically behind neck) ---
    this.leftPalmGroup.position.set(0, -0.23, -0.14);
    const palm = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.105, 0.28, 8, 14),
      palmMat,
    );
    palm.rotation.z = Math.PI / 2;
    palm.scale.set(1, 1, 0.65);
    this.leftPalmGroup.add(palm);

    const wrist = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.074, 0.20, 6, 12),
      palmMat,
    );
    wrist.position.set(0.05, -0.08, -0.08);
    wrist.rotation.x = -0.55;
    wrist.rotation.z = 0.15;
    this.leftPalmGroup.add(wrist);

    this.leftWristAnchor.position.set(0.06, -0.10, -0.10);
    this.leftPalmGroup.add(this.leftWristAnchor);

    // Thumb resting behind neck, peeking cleanly near upper edge
    const thumb = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.042, 0.20, 6, 10),
      mannequinMat,
    );
    thumb.position.set(-0.08, 0.30, -0.02);
    thumb.rotation.z = -0.22;
    thumb.rotation.x = 0.28;
    this.leftPalmGroup.add(thumb);
    this.leftHandRoot.add(this.leftPalmGroup);

    for (const f of [1, 2, 3, 4] as const) {
      const root = new THREE.Group();
      const proximal = new THREE.Group();
      const distal = new THREE.Group();

      const baseX = (f - 2.5) * 0.138;
      root.position.set(baseX, -0.25, 0.045);

      const seg1 = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.035, 0.13, 6, 10),
        mannequinMat,
      );
      seg1.position.set(0, 0.07, 0.08);
      seg1.rotation.x = -0.82;
      proximal.add(seg1);

      const knuckle = new THREE.Mesh(new THREE.SphereGeometry(0.038, 10, 10), jointMat);
      knuckle.position.set(0, 0.14, 0.16);
      proximal.add(knuckle);

      const seg2 = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.030, 0.11, 6, 10),
        mannequinMat,
      );
      seg2.position.set(0, 0.04, -0.06);
      seg2.rotation.x = 0.96;
      distal.position.set(0, 0.14, 0.16);
      distal.add(seg2);

      const tipMat = new THREE.MeshStandardMaterial({
        color: 0xe7c3a2,
        roughness: 0.36,
        emissive: new THREE.Color(0x000000),
        emissiveIntensity: 0,
      });
      const tipMesh = new THREE.Mesh(new THREE.SphereGeometry(0.036, 12, 12), tipMat);
      tipMesh.scale.set(1.0, 0.88, 1.0);
      tipMesh.position.set(0, 0.08, -0.12);
      distal.add(tipMesh);

      proximal.add(distal);
      root.add(proximal);
      this.leftHandRoot.add(root);

      this.leftFingers.push({
        fingerNumber: f,
        root,
        proximal,
        distal,
        tipMesh,
        tipMat,
        currentPos: new THREE.Vector3(baseX, -0.06, STRING_Z + 0.16),
        targetPos: new THREE.Vector3(baseX, -0.06, STRING_Z + 0.16),
        pressAmount: 0,
      });
    }

    this.leftHandRoot.position.set(this.leftHandX, 0, 0);
    this.guitarRoot.add(this.leftHandRoot);

    // --- RIGHT HAND (Articulated 5-Finger Picking Hand + High-Contrast Plectrum) ---
    this.rightHandRoot.position.set(3.42, 0, STRING_Z + 0.20);

    this.rightStandaloneForearm = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.082, 0.52, 8, 12),
      palmMat,
    );
    this.rightStandaloneForearm.position.set(0.34, 0.34, 0.06);
    this.rightStandaloneForearm.rotation.z = -0.78;
    this.rightStandaloneForearm.rotation.x = 0.18;
    this.rightStandaloneForearm.visible = false;
    this.rightHandRoot.add(this.rightStandaloneForearm);

    this.rightWristAnchor.position.set(0.17, 0.17, 0.03);
    this.rightHandRoot.add(this.rightWristAnchor);

    const rPalm = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.095, 0.17, 8, 12),
      palmMat,
    );
    rPalm.position.set(0.13, 0.12, 0.02);
    rPalm.rotation.z = -0.78;
    rPalm.scale.set(1, 1, 0.62);
    this.rightHandRoot.add(rPalm);

    // Thumb + Index gripping luminous amber guitar pick
    const rThumb = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.032, 0.14, 6, 10),
      mannequinMat,
    );
    rThumb.position.set(0.03, 0.06, -0.04);
    rThumb.rotation.x = 0.68;
    rThumb.rotation.z = 0.45;
    this.rightPickPivot.add(rThumb);

    const rIndex = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.030, 0.14, 6, 10),
      mannequinMat,
    );
    rIndex.position.set(0.01, -0.01, -0.04);
    rIndex.rotation.x = 0.78;
    rIndex.rotation.z = 0.32;
    this.rightPickPivot.add(rIndex);

    // Middle, Ring & Pinky fingers arched naturally over treble strings
    for (let fi = 0; fi < 3; fi++) {
      const fLen = 0.135 - fi * 0.016;
      const fMesh = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.025 - fi * 0.002, fLen, 6, 10),
        mannequinMat,
      );
      fMesh.position.set(0.05 + fi * 0.048, -0.08 - fi * 0.032, -0.045);
      fMesh.rotation.x = 0.85;
      fMesh.rotation.z = 0.25;
      this.rightPickPivot.add(fMesh);

      const fTip = new THREE.Mesh(
        new THREE.SphereGeometry(0.026 - fi * 0.002, 8, 8),
        mannequinMat,
      );
      fTip.position.set(0.025 + fi * 0.048, -0.11 - fi * 0.032, -0.105);
      this.rightPickPivot.add(fTip);
    }

    const pickMat = new THREE.MeshStandardMaterial({
      color: 0xfde047,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.65,
      roughness: 0.20,
      metalness: 0.10,
    });
    const pickShape = new THREE.Shape();
    pickShape.moveTo(0, 0.085);
    pickShape.lineTo(-0.065, -0.05);
    pickShape.quadraticCurveTo(0, -0.102, 0.065, -0.05);
    pickShape.closePath();
    const pickMesh = new THREE.Mesh(
      new THREE.ExtrudeGeometry(pickShape, { depth: 0.014, bevelEnabled: false }),
      pickMat,
    );
    pickMesh.position.set(-0.025, -0.025, -0.145);
    pickMesh.rotation.y = Math.PI * 0.34;
    pickMesh.rotation.x = 0.42;
    this.rightPickPivot.add(pickMesh);

    this.rightHandRoot.add(this.rightPickPivot);
    this.guitarRoot.add(this.rightHandRoot);
  }

  private buildNoteMarkersAndHighway() {
    // Pool of 6 high-visibility fretboard target glow rings + center beads
    const ringGeo = new THREE.RingGeometry(0.048, 0.082, 24);
    const dotGeo = new THREE.SphereGeometry(0.038, 12, 12);
    for (let i = 0; i < 6; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        emissive: 0xf59e0b,
        emissiveIntensity: 1.1,
        roughness: 0.25,
        transparent: true,
        opacity: 0.92,
      });
      const ring = new THREE.Mesh(ringGeo, mat);
      const dot = new THREE.Mesh(dotGeo, mat);
      ring.visible = false;
      dot.visible = false;
      this.guitarRoot.add(ring, dot);
      this.fretMarkerPool.push({ ring, dot, mat });
    }

    // Pool of 18 upcoming 3D note highway cue pills descending toward fretboard
    const pillGeo = new THREE.CapsuleGeometry(0.024, 0.075, 4, 10);
    pillGeo.rotateZ(Math.PI / 2);
    for (let i = 0; i < 18; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.7,
        roughness: 0.25,
        transparent: true,
        opacity: 0.75,
      });
      const mesh = new THREE.Mesh(pillGeo, mat);
      mesh.visible = false;
      this.guitarRoot.add(mesh);
      this.highwayPool.push({ mesh, mat });
    }
  }

  public setFinish(finish: GuitarFinish) {
    const palette = FINISH_PALETTES[finish];
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    const oldTop = this.topSoundboardMat.map;
    const newTop = createWoodTexture(
      palette.topBase,
      palette.topGrain,
      palette.topEdge,
      finish === 'sunburst',
    );
    newTop.anisotropy = maxAniso;
    this.topSoundboardMat.map = newTop;
    this.topSoundboardMat.roughness = palette.roughnessTop;
    this.topSoundboardMat.needsUpdate = true;
    oldTop?.dispose();

    const oldBack = this.backSidesMat.map;
    const newBack = createWoodTexture(palette.backWood, '#1a0c06', palette.backWood);
    newBack.anisotropy = maxAniso;
    this.backSidesMat.map = newBack;
    this.backSidesMat.needsUpdate = true;
    oldBack?.dispose();

    this.neckMat.color.set(palette.neckWood);
    if (this.isPlaying || this.cameraAnimating) {
      this.renderImmediate();
    } else {
      this.requestRender();
    }
  }

  public setCameraPreset(preset: CameraPreset) {
    this.currentPreset = preset;
    const pose = CAMERA_POSES[preset];
    this.desiredCamPos.copy(pose.position);
    this.desiredCamTarget.copy(pose.target);
    this.cameraAnimating = true;
    this.ensureAnimating();
  }

  public setShowHighway(show: boolean) {
    this.showHighway = show;
    if (!show) {
      for (const h of this.highwayPool) h.mesh.visible = false;
    }
    this.requestRender();
  }

  public setShowPerformer(show: boolean) {
    this.showPerformer = show;
    this.guitaristRig.setVisible(show);
    this.guitarStandGroup.visible = !show;
    this.rightStandaloneForearm.visible = !show;
    this.requestRender();
  }

  public setCapo(capo: number) {
    this.currentCapo = Math.max(0, Math.min(12, capo));
    if (this.currentCapo > 0) {
      const fx = NUT_X + computeFretDistance(SCALE_LENGTH, this.currentCapo) - 0.04;
      this.capoGroup.position.set(fx, 0, 0);
      this.capoGroup.visible = true;
    } else {
      this.capoGroup.visible = false;
    }
    this.requestRender();
  }

  public setPlaying(playing: boolean) {
    this.isPlaying = playing;
    if (playing) {
      this.lastTimeMs = performance.now();
      this.ensureAnimating();
    } else {
      this.requestRender();
    }
  }

  public applyPlaybackSnapshot(snapshot: PlaybackSnapshot, tab: GuitarTab) {
    this.latestSnapshot = snapshot;
    this.currentTempo = tab.tempo || 96;
    this.currentAnchorFret = Math.max(1, snapshot.handAnchorFret);
    if (tab.capo !== this.currentCapo) {
      this.setCapo(tab.capo);
    }

    // Trigger string vibration & right-hand pluck pulse when notes fire
    if (snapshot.justTriggeredEvents.length > 0) {
      let sumY = 0;
      let count = 0;
      for (const tev of snapshot.justTriggeredEvents) {
        for (const n of tev.event.notes) {
          const sv = this.strings.find((s) => s.stringNum === n.string);
          if (sv) {
            sv.vibrationAmp = 0.052;
            sv.vibrationPhase = 0;
            sv.fretHoldX =
              n.fret > 0
                ? NUT_X + computeFretDistance(SCALE_LENGTH, n.fret)
                : this.currentCapo > 0
                  ? NUT_X + computeFretDistance(SCALE_LENGTH, this.currentCapo)
                  : NUT_X;
          }
          sumY += getStringYAtX(n.string, 3.4);
          count++;
        }
      }
      if (count > 0) {
        this.rightHandTargetY = sumY / count;
        this.rightPluckPulse = 1.0;
      }
    }

    // Update left hand target anchor X
    const anchorFret = Math.max(1, snapshot.handAnchorFret);
    const anchorX = NUT_X + computeFingerTargetDistance(SCALE_LENGTH, anchorFret);
    this.leftHandTargetX = anchorX;

    // Reset finger targets to hovering position, then assign pressed targets
    for (const fg of this.leftFingers) {
      const restLocalX = (fg.fingerNumber - 2.5) * 0.135;
      fg.targetPos.set(this.leftHandTargetX + restLocalX, -0.06, STRING_Z + 0.14);
      fg.pressAmount = 0;
    }

    // Hide all markers before activating current ones
    for (const m of this.fretMarkerPool) {
      m.ring.visible = false;
      m.dot.visible = false;
    }

    snapshot.activeNotes.slice(0, 6).forEach((note: ActiveGuitarNote, idx: number) => {
      const targetX =
        note.fret > 0
          ? NUT_X + computeFingerTargetDistance(SCALE_LENGTH, note.fret)
          : NUT_X + 0.03;
      const targetY = getStringYAtX(note.string, targetX);

      // Update fretboard indicator ring
      const marker = this.fretMarkerPool[idx];
      if (marker) {
        marker.ring.visible = true;
        marker.dot.visible = true;
        marker.ring.position.set(targetX, targetY, FRETBOARD_Z + 0.015);
        marker.dot.position.set(targetX, targetY, STRING_Z + 0.005);
        const isOpen = note.fret === 0;
        _colorA.setHex(isOpen ? 0x34d399 : 0xf59e0b);
        marker.mat.color.copy(_colorA);
        marker.mat.emissive.copy(_colorA);
        marker.mat.emissiveIntensity = 0.6 + note.intensity * 0.9;
      }

      // Position matching left-hand finger onto the fretboard
      if (note.fret > 0 && note.finger) {
        const fg = this.leftFingers.find((f) => f.fingerNumber === note.finger);
        if (fg) {
          fg.targetPos.set(targetX, targetY, STRING_Z + 0.015);
          fg.pressAmount = 1;
        }
      }
    });

    // Update upcoming 3D Note Highway cues
    for (const h of this.highwayPool) h.mesh.visible = false;
    if (this.showHighway) {
      let poolIdx = 0;
      for (const tev of snapshot.upcomingEvents) {
        const dt = tev.startSec - snapshot.currentSec;
        if (dt < 0.02 || dt > 1.8) continue;
        for (const n of tev.event.notes) {
          if (poolIdx >= this.highwayPool.length) break;
          const item = this.highwayPool[poolIdx++];
          const fx =
            n.fret > 0
              ? NUT_X + computeFingerTargetDistance(SCALE_LENGTH, n.fret)
              : NUT_X + 0.04;
          const fy = getStringYAtX(n.string, fx);
          const zOffset = STRING_Z + 0.06 + dt * 0.68;
          item.mesh.position.set(fx, fy, zOffset);
          item.mesh.visible = true;
          item.mat.opacity = THREE.MathUtils.clamp(1.0 - dt / 1.9, 0.25, 0.9);
          _colorA.setHex(n.fret === 0 ? 0x34d399 : 0x38bdf8);
          item.mat.color.copy(_colorA);
          item.mat.emissive.copy(_colorA);
        }
      }
    }

    if (!this.isPlaying) {
      this.requestRender();
    }
  }

  private stepSimulation(dt: number) {
    // 1. Smoothly damp camera preset transitions
    if (this.cameraAnimating) {
      const k = 1 - Math.exp(-8.5 * dt);
      this.camera.position.lerp(this.desiredCamPos, k);
      this.controls.target.lerp(this.desiredCamTarget, k);
      if (
        this.camera.position.distanceTo(this.desiredCamPos) < 0.015 &&
        this.controls.target.distanceTo(this.desiredCamTarget) < 0.015
      ) {
        this.camera.position.copy(this.desiredCamPos);
        this.controls.target.copy(this.desiredCamTarget);
        this.cameraAnimating = false;
      }
    }

    // 2. Smoothly glide Left Hand along neck & animate 4 articulated fingers
    this.leftHandX = THREE.MathUtils.damp(this.leftHandX, this.leftHandTargetX, 14, dt);
    this.leftHandRoot.position.x = this.leftHandX;

    for (const fg of this.leftFingers) {
      // Convert world guitarRoot target into leftHandRoot local X
      _vec3A.set(
        fg.targetPos.x - this.leftHandX,
        fg.targetPos.y,
        fg.targetPos.z,
      );
      fg.currentPos.x = THREE.MathUtils.damp(fg.currentPos.x, _vec3A.x, 18, dt);
      fg.currentPos.y = THREE.MathUtils.damp(fg.currentPos.y, _vec3A.y, 18, dt);
      fg.currentPos.z = THREE.MathUtils.damp(fg.currentPos.z, _vec3A.z, 22, dt);

      // Position finger base so pressed tip lands accurately onto strings 1..6 (dy ≈ +0.25)
      fg.root.position.x = fg.currentPos.x * 0.78;
      fg.root.position.y = THREE.MathUtils.clamp(fg.currentPos.y - 0.252, -0.43, -0.06);
      fg.proximal.rotation.z = THREE.MathUtils.clamp(-fg.currentPos.x * 0.32, -0.32, 0.32);
      const liftRatio = THREE.MathUtils.clamp(
        (fg.currentPos.z - STRING_Z) / 0.16,
        0,
        1,
      );
      fg.proximal.rotation.x = THREE.MathUtils.lerp(0.12, -0.38, liftRatio);
      fg.distal.rotation.x = THREE.MathUtils.lerp(0.45, 0.05, liftRatio);
      fg.tipMat.emissive.setHex(fg.pressAmount > 0.5 ? 0xf59e0b : 0x000000);
      fg.tipMat.emissiveIntensity = fg.pressAmount > 0.5 ? 1.15 : 0;
    }

    // 3. Smoothly glide Right Hand over soundhole & execute pluck pulse + flash ring
    this.rightHandY = THREE.MathUtils.damp(this.rightHandY, this.rightHandTargetY, 16, dt);
    this.rightPluckPulse = Math.max(0, this.rightPluckPulse - dt * 4.4);
    const pluckDip = Math.sin(this.rightPluckPulse * Math.PI) * 0.12;
    this.rightHandRoot.position.y = this.rightHandY - pluckDip * 0.45;
    this.rightPickPivot.rotation.x = -pluckDip * 2.8;

    if (this.rightPluckPulse > 0.02) {
      this.pluckFlashRing.visible = true;
      this.pluckFlashRing.position.set(3.34, this.rightHandY, STRING_Z + 0.02);
      const pulseScale = 1.0 + (1.0 - this.rightPluckPulse) * 1.9;
      this.pluckFlashRing.scale.setScalar(pulseScale);
      this.pluckFlashMat.opacity = this.rightPluckPulse * 0.82;
    } else {
      this.pluckFlashRing.visible = false;
    }

    // 3b. Update 3D Guitarist Character posture, head nod, and 2-bone IK arms to exact wrist anchors
    if (this.showPerformer) {
      this.guitarRoot.updateMatrixWorld(true);
      this.leftWristAnchor.getWorldPosition(_leftWristWorld);
      this.rightWristAnchor.getWorldPosition(_rightWristWorld);
      this.guitaristRig.update(
        dt,
        this.isPlaying,
        this.currentTempo,
        this.currentAnchorFret,
        _leftWristWorld,
        _rightWristWorld,
      );
    }

    // 4. Update physical standing-wave string vibration & glowing active string aura
    const activeMap = new Map<GuitarStringNumber, ActiveGuitarNote>();
    if (this.latestSnapshot) {
      for (const n of this.latestSnapshot.activeNotes) {
        activeMap.set(n.string, n);
      }
    }

    for (const sv of this.strings) {
      const active = activeMap.get(sv.stringNum);
      if (active && this.isPlaying) {
        sv.vibrationAmp = Math.max(sv.vibrationAmp, active.intensity * 0.044);
      }
      sv.vibrationAmp *= Math.exp(-3.1 * dt);
      sv.vibrationPhase += dt * (48 + (7 - sv.stringNum) * 14);

      const posAttr = sv.geometry.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const base = sv.basePositions;

      const glowPosAttr = sv.glowGeometry.attributes.position as THREE.BufferAttribute;
      const glowArr = glowPosAttr.array as Float32Array;
      const glowBase = sv.baseGlowPositions;

      if (sv.vibrationAmp > 0.0004) {
        const waveVal = Math.sin(sv.vibrationPhase) * sv.vibrationAmp;
        const holdX = sv.fretHoldX;
        const activeLen = Math.max(0.5, BRIDGE_X - holdX);
        for (let i = 0; i < posAttr.count; i++) {
          const bx = base[i * 3];
          const by = base[i * 3 + 1];
          const bz = base[i * 3 + 2];
          const gbx = glowBase[i * 3];
          const gby = glowBase[i * 3 + 1];
          const gbz = glowBase[i * 3 + 2];
          if (bx > holdX && bx < BRIDGE_X) {
            const u = (bx - holdX) / activeLen;
            const env = Math.sin(Math.PI * u);
            const dy = waveVal * env;
            const dz = waveVal * 0.45 * env;
            arr[i * 3] = bx;
            arr[i * 3 + 1] = by + dy;
            arr[i * 3 + 2] = bz + dz;
            glowArr[i * 3] = gbx;
            glowArr[i * 3 + 1] = gby + dy;
            glowArr[i * 3 + 2] = gbz + dz;
          } else {
            arr[i * 3] = bx;
            arr[i * 3 + 1] = by;
            arr[i * 3 + 2] = bz;
            glowArr[i * 3] = gbx;
            glowArr[i * 3 + 1] = gby;
            glowArr[i * 3 + 2] = gbz;
          }
        }
        posAttr.needsUpdate = true;
        glowPosAttr.needsUpdate = true;
      }

      if (active) {
        _colorA.setHex(active.fret === 0 ? 0x34d399 : 0xfbbf24);
        sv.material.emissive.copy(_colorA);
        sv.material.emissiveIntensity = 0.95 + active.intensity * 0.9;
        sv.glowMesh.visible = true;
        sv.glowMaterial.color.copy(_colorA);
        sv.glowMaterial.opacity = 0.22 + active.intensity * 0.28;
      } else {
        sv.material.emissive.setHex(0x000000);
        sv.material.emissiveIntensity = 0;
        sv.glowMesh.visible = false;
      }
    }
  }

  private ensureAnimating() {
    if (this.animLoopActive || this.disposed) return;
    this.animLoopActive = true;
    this.lastTimeMs = performance.now();

    const tick = () => {
      this.frameId = 0;
      if (this.disposed) {
        this.animLoopActive = false;
        return;
      }

      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTimeMs) / 1000));
      this.lastTimeMs = now;

      this.stepSimulation(dt);
      this.controls.update();
      this.renderer.render(this.scene, this.camera);

      const keepLooping =
        this.isPlaying ||
        this.cameraAnimating ||
        this.rightPluckPulse > 0.01 ||
        this.strings.some((s) => s.vibrationAmp > 0.0008);

      if (keepLooping) {
        if (this.isSoftwareGl) {
          this.afterDraw(() => {
            if (!this.disposed && this.animLoopActive) {
              this.frameId = window.setTimeout(tick, 16);
            }
          });
        } else {
          this.frameId = requestAnimationFrame(tick);
        }
      } else {
        this.animLoopActive = false;
      }
    };

    if (this.isSoftwareGl) {
      this.frameId = window.setTimeout(tick, 16);
    } else {
      this.frameId = requestAnimationFrame(tick);
    }
  }

  private afterDraw(cb: () => void) {
    if (this.afterDrawTimerId) {
      clearTimeout(this.afterDrawTimerId);
      this.afterDrawTimerId = 0;
    }
    try {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          this.afterDrawTimerId = 0;
          if (this.disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            this.afterDrawTimerId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            this.afterDrawTimerId = window.setTimeout(() => {
              this.afterDrawTimerId = 0;
              cb();
            }, 60);
          }
        };
        this.afterDrawTimerId = window.setTimeout(poll, 5);
        return;
      }
    } catch {
      // Fallback if fenceSync unavailable
    }
    this.afterDrawTimerId = window.setTimeout(() => {
      this.afterDrawTimerId = 0;
      cb();
    }, 60);
  }

  public requestRender() {
    if (this.disposed || this.isPlaying || this.cameraAnimating) return;
    if (this.renderBusy) {
      this.renderDirty = true;
      return;
    }
    this.renderBusy = true;
    this.renderReqId = requestAnimationFrame(() => {
      this.renderReqId = 0;
      if (this.disposed) return;
      this.renderDirty = false;
      this.stepSimulation(0.016);
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
      const done = () => {
        this.renderBusy = false;
        if ((this.isPlaying || this.cameraAnimating) && !this.disposed) {
          this.ensureAnimating();
        } else if (this.renderDirty && !this.disposed) {
          this.requestRender();
        }
      };
      if (this.isSoftwareGl) {
        this.afterDraw(done);
      } else {
        done();
      }
    });
  }

  public renderImmediate() {
    if (this.disposed) return;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  public stepAndRenderForExport(dt: number) {
    if (this.disposed) return;
    const prevPlaying = this.isPlaying;
    this.isPlaying = true;
    this.stepSimulation(Math.min(0.05, Math.max(0.005, dt)));
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.isPlaying = prevPlaying;
  }

  private stopLoop() {
    this.animLoopActive = false;
    if (this.frameId) {
      cancelAnimationFrame(this.frameId);
      clearTimeout(this.frameId);
      this.frameId = 0;
    }
    if (this.renderReqId) {
      cancelAnimationFrame(this.renderReqId);
      this.renderReqId = 0;
    }
    if (this.afterDrawTimerId) {
      clearTimeout(this.afterDrawTimerId);
      this.afterDrawTimerId = 0;
    }
  }

  private handleResize = () => {
    if (this.disposed) return;
    const width = Math.max(320, this.container.clientWidth);
    const height = Math.max(240, this.container.clientHeight);
    const aspect = width / height;
    this.camera.aspect = aspect;
    this.camera.fov = aspect < 1.25 ? 48 : 40;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.renderImmediate();
  };

  public dispose() {
    this.disposed = true;
    this.stopLoop();
    window.removeEventListener('resize', this.handleResize);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.controls.dispose();
    this.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.geometry?.dispose();
        if (Array.isArray(mesh.material)) {
          mesh.material.forEach((m) => m.dispose());
        } else {
          mesh.material?.dispose();
        }
      }
    });
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}

export { _vec3B };
