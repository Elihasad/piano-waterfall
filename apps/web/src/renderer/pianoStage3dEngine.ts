import * as THREE from 'three';
import { computeSongFingerings } from '../core/fingering';
import { clampMidi } from '../core/noteNames';
import { resolveEffectiveHand } from '../core/parsers/handSeparation';
import { resolveNoteBarColor } from '../core/pitchColors';
import type {
  Camera3DPreset,
  FingerNumber,
  Hand,
  HandControlState,
  HandSplitMode,
  NoteColorMode,
  Song,
} from '../core/types';
import {
  BLACK_KEY_HEIGHT,
  BLACK_KEY_LENGTH,
  BLACK_KEY_WIDTH,
  getPiano3DKeySpecs,
  KEYBOARD_TOTAL_WIDTH,
  WHITE_KEY_HEIGHT,
  WHITE_KEY_LENGTH,
  WHITE_KEY_WIDTH,
  type Key3DSpec,
} from './piano3dGeometry';

export interface Stage3DFrameInput {
  song: Song;
  currentTimeSec: number;
  transpose: number;
  hands: HandControlState;
  handSplitMode: HandSplitMode;
  noteColorMode: NoteColorMode;
  leftHandColor: string;
  rightHandColor: string;
  show3dHands: boolean;
  show3dWaterfall: boolean;
  cameraPreset: Camera3DPreset;
  manualPressedMidis: Set<number>;
  waitingMidis: Set<number>;
  isPlaying: boolean;
  dtSec: number;
}

interface Key3DActor {
  spec: Key3DSpec;
  pivot: THREE.Group;
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  baseColor: THREE.Color;
  leverPivot: THREE.Group;
  hammerPivot: THREE.Group;
  dip: number;
  targetDip: number;
  hammerAngle: number;
  hammerVel: number;
  wasActive: boolean;
}

interface FingerRig {
  fingerNum: FingerNumber;
  mcpPivot: THREE.Group;
  pipPivot: THREE.Group;
  restLocalX: number;
  restLocalZ: number;
  pressAmount: number;
  spreadOffset: number;
  reachZ: number;
}

interface HandRig3D {
  hand: Hand;
  root: THREE.Group;
  wristPivot: THREE.Group;
  fingers: FingerRig[];
  currentX: number;
  currentY: number;
  currentZ: number;
  currentRoll: number;
  opacityTarget: number;
}

const MAX_WATERFALL_INSTANCES = 320;
const WATERFALL_LOOKAHEAD_SEC = 2.6;
const WATERFALL_MAX_HEIGHT = 3.55;
const WATERFALL_BASE_Y = 0.14;
const WATERFALL_Z = -0.06;

const CAMERA_VIEWS: Record<
  Exclude<Camera3DPreset, 'auto'>,
  { pos: THREE.Vector3; target: THREE.Vector3; fov: number }
> = {
  angle: {
    pos: new THREE.Vector3(4.55, 2.55, 4.35),
    target: new THREE.Vector3(-0.25, 0.42, -0.08),
    fov: 38,
  },
  overhead: {
    pos: new THREE.Vector3(0.0, 9.2, 2.15),
    target: new THREE.Vector3(0.0, 0.0, 0.25),
    fov: 40,
  },
  keylevel: {
    pos: new THREE.Vector3(5.6, 0.82, 2.25),
    target: new THREE.Vector3(-0.8, 0.34, 0.12),
    fov: 35,
  },
  firstperson: {
    pos: new THREE.Vector3(0.0, 3.85, 4.95),
    target: new THREE.Vector3(0.0, 0.12, 0.05),
    fov: 44,
  },
};

const AUTO_DIRECTOR_SEQUENCE: Array<Exclude<Camera3DPreset, 'auto'>> = [
  'angle',
  'keylevel',
  'firstperson',
  'overhead',
];

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * Math.max(0, Math.min(1, t));
}

function createHandRig(
  hand: Hand,
  skinMat: THREE.MeshStandardMaterial,
  sleeveMat: THREE.MeshStandardMaterial,
): HandRig3D {
  const dir = hand === 'right' ? 1 : -1;
  const root = new THREE.Group();
  const wristPivot = new THREE.Group();
  root.add(wristPivot);

  // Sculpted Forearm + Tailored Dark Studio Sleeve Cuff
  const forearmGeo = new THREE.CapsuleGeometry(0.18, 1.35, 8, 14);
  const forearm = new THREE.Mesh(forearmGeo, sleeveMat);
  forearm.rotation.x = Math.PI / 2;
  forearm.position.set(0, 0.08, 1.48);
  forearm.scale.set(1.15, 1.0, 0.78);
  forearm.castShadow = true;
  wristPivot.add(forearm);

  // Subtle ivory shirt cuff rim
  const cuffMat = new THREE.MeshStandardMaterial({
    color: 0xe7e1d3,
    roughness: 0.72,
    metalness: 0.02,
  });
  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.195, 0.205, 0.12, 16), cuffMat);
  cuff.rotation.x = Math.PI / 2;
  cuff.position.set(0, 0.075, 0.78);
  cuff.scale.set(1.15, 1.0, 0.76);
  wristPivot.add(cuff);

  // Wrist bridge
  const wristBridge = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 10), skinMat);
  wristBridge.position.set(0, 0.04, 0.65);
  wristBridge.scale.set(1.22, 0.68, 1.05);
  wristBridge.castShadow = true;
  wristPivot.add(wristBridge);

  // Sculpted Arched Palm (metacarpal dome)
  const palm = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.17, 0.64), skinMat);
  palm.position.set(0.02 * dir, 0.06, 0.34);
  palm.castShadow = true;
  palm.receiveShadow = true;
  wristPivot.add(palm);

  const palmArch = new THREE.Mesh(new THREE.SphereGeometry(0.35, 16, 12), skinMat);
  palmArch.position.set(0.02 * dir, 0.09, 0.34);
  palmArch.scale.set(1.06, 0.38, 1.05);
  palmArch.castShadow = true;
  wristPivot.add(palmArch);

  // 5 Articulated Fingers (1=thumb .. 5=pinky)
  const specs: Array<{
    num: FingerNumber;
    xOff: number;
    zBase: number;
    proxLen: number;
    distLen: number;
    radius: number;
  }> = [
    { num: 1, xOff: -0.34 * dir, zBase: 0.32, proxLen: 0.27, distLen: 0.22, radius: 0.056 },
    { num: 2, xOff: -0.21 * dir, zBase: 0.04, proxLen: 0.32, distLen: 0.27, radius: 0.049 },
    { num: 3, xOff: -0.02 * dir, zBase: 0.01, proxLen: 0.36, distLen: 0.29, radius: 0.05 },
    { num: 4, xOff: 0.16 * dir, zBase: 0.04, proxLen: 0.33, distLen: 0.27, radius: 0.047 },
    { num: 5, xOff: 0.32 * dir, zBase: 0.11, proxLen: 0.26, distLen: 0.22, radius: 0.043 },
  ];

  const fingers: FingerRig[] = [];

  for (const fs of specs) {
    const mcpPivot = new THREE.Group();
    mcpPivot.position.set(fs.xOff, 0.08, fs.zBase);
    wristPivot.add(mcpPivot);

    // Knuckle sphere
    const knuckle = new THREE.Mesh(new THREE.SphereGeometry(fs.radius * 1.12, 10, 8), skinMat);
    knuckle.castShadow = true;
    mcpPivot.add(knuckle);

    // Proximal phalanx extending toward -Z (into keyboard)
    const prox = new THREE.Mesh(
      new THREE.CapsuleGeometry(fs.radius, Math.max(0.06, fs.proxLen - fs.radius * 2), 6, 10),
      skinMat,
    );
    prox.rotation.x = Math.PI / 2;
    prox.position.set(0, 0, -fs.proxLen / 2);
    prox.castShadow = true;
    mcpPivot.add(prox);

    // PIP joint (middle finger bend)
    const pipPivot = new THREE.Group();
    pipPivot.position.set(0, 0, -fs.proxLen);
    mcpPivot.add(pipPivot);

    const dist = new THREE.Mesh(
      new THREE.CapsuleGeometry(fs.radius * 0.88, Math.max(0.05, fs.distLen - fs.radius * 1.7), 6, 10),
      skinMat,
    );
    dist.rotation.x = Math.PI / 2;
    dist.position.set(0, 0, -fs.distLen / 2);
    dist.castShadow = true;
    pipPivot.add(dist);

    // Natural resting arch
    mcpPivot.rotation.x = fs.num === 1 ? -0.18 : -0.22;
    pipPivot.rotation.x = fs.num === 1 ? -0.25 : -0.58;

    fingers.push({
      fingerNum: fs.num,
      mcpPivot,
      pipPivot,
      restLocalX: fs.xOff,
      restLocalZ: fs.zBase,
      pressAmount: 0,
      spreadOffset: 0,
      reachZ: 0,
    });
  }

  const startX = hand === 'left' ? -1.4 : 1.15;
  root.position.set(startX, 0.44, 1.38);

  return {
    hand,
    root,
    wristPivot,
    fingers,
    currentX: startX,
    currentY: 0.44,
    currentZ: 1.38,
    currentRoll: 0,
    opacityTarget: 1,
  };
}

/**
 * Self-contained Procedural Three.js WebGL2 Concert Upright Piano Stage Engine:
 * - Open-front upright piano with 88 spring-physics keys, wooden key levers,
 *   brass pressure rail, shimmering strings, and 88 articulated wool-felt hammers
 * - Biomechanical 3D Left & Right Pianist Hands driven by `computeSongFingerings()`
 * - Single-draw-call InstancedMesh 3D Glowing Waterfall Bars (Rousseau/SeeMusic style)
 * - 5 Studio Camera Presets + Dynamic Auto Camera Director + Key Raycasting
 */
export class PianoStage3DEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private keyActors = new Map<number, Key3DActor>();
  private pickableMeshes: THREE.Object3D[] = [];
  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();

  private leftHandRig: HandRig3D;
  private rightHandRig: HandRig3D;

  private waterfallMesh: THREE.InstancedMesh;
  private impactGlowMesh: THREE.InstancedMesh;
  private dustPoints: THREE.Points;
  private dummyObj = new THREE.Object3D();
  private tmpColor = new THREE.Color();

  private currentCamPos = CAMERA_VIEWS.angle.pos.clone();
  private currentCamTarget = CAMERA_VIEWS.angle.target.clone();
  private currentFov = CAMERA_VIEWS.angle.fov;
  private userOrbitYaw = 0;
  private userOrbitPitch = 0;
  private directorElapsed = 0;
  private totalTime = 0;
  private activeCentroidX = 0;
  private disposed = false;

  constructor(container: HTMLElement) {
    this.container = container;
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 1.75));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.16;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#0a090d');
    this.scene.fog = new THREE.FogExp2('#0a090d', 0.042);

    this.camera = new THREE.PerspectiveCamera(this.currentFov, width / height, 0.1, 60);
    this.camera.position.copy(this.currentCamPos);
    this.camera.lookAt(this.currentCamTarget);

    this.setupStudioLighting(isMobile);
    this.buildPianoCabinetAndAction();

    const skinMat = new THREE.MeshStandardMaterial({
      color: 0xd9a788,
      roughness: 0.58,
      metalness: 0.02,
    });
    const sleeveMat = new THREE.MeshStandardMaterial({
      color: 0x161822,
      roughness: 0.85,
      metalness: 0.04,
    });
    this.leftHandRig = createHandRig('left', skinMat, sleeveMat);
    this.rightHandRig = createHandRig('right', skinMat, sleeveMat);
    this.scene.add(this.leftHandRig.root);
    this.scene.add(this.rightHandRig.root);

    // 3D Glowing Waterfall Bars (InstancedMesh: 1 draw call for up to 320 notes!)
    const barGeo = new THREE.BoxGeometry(1, 1, 1);
    const barMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x222222,
      emissiveIntensity: 0.55,
      roughness: 0.22,
      metalness: 0.12,
      transparent: true,
      opacity: 0.82,
    });
    this.waterfallMesh = new THREE.InstancedMesh(barGeo, barMat, MAX_WATERFALL_INSTANCES);
    this.waterfallMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.waterfallMesh.count = 0;
    this.waterfallMesh.frustumCulled = false;
    this.scene.add(this.waterfallMesh);

    // Glowing impact pads right at the keybed edge
    const glowGeo = new THREE.PlaneGeometry(1, 1);
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.impactGlowMesh = new THREE.InstancedMesh(glowGeo, glowMat, 88);
    this.impactGlowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.impactGlowMesh.count = 0;
    this.impactGlowMesh.frustumCulled = false;
    this.scene.add(this.impactGlowMesh);

    // Warm floating studio dust motes
    this.dustPoints = this.buildDustMotes();
    this.scene.add(this.dustPoints);
  }

  get domElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  private setupStudioLighting(isMobile: boolean): void {
    const hemi = new THREE.HemisphereLight(0xffeed4, 0x16141f, 0.52);
    this.scene.add(hemi);

    // Warm Golden Concert Overhead Key Spot
    const keySpot = new THREE.SpotLight(0xffe4b5, 42, 26, Math.PI * 0.42, 0.55, 1.35);
    keySpot.position.set(1.8, 7.2, 4.6);
    keySpot.target.position.set(0, 0.2, -0.2);
    keySpot.castShadow = true;
    const shadowSize = isMobile ? 1024 : 2048;
    keySpot.shadow.mapSize.set(shadowSize, shadowSize);
    keySpot.shadow.bias = -0.0005;
    keySpot.shadow.camera.near = 1.5;
    keySpot.shadow.camera.far = 18;
    this.scene.add(keySpot);
    this.scene.add(keySpot.target);

    // Warm wood/brass interior uplight illuminating the exposed hammers & strings
    const actionLight = new THREE.PointLight(0xffbe73, 7.5, 15, 1.5);
    actionLight.position.set(-2.4, 2.2, 1.2);
    this.scene.add(actionLight);

    const actionLightR = new THREE.PointLight(0xffd296, 6.0, 15, 1.5);
    actionLightR.position.set(3.2, 2.1, 1.0);
    this.scene.add(actionLightR);

    // Subtle cool indigo rim light from behind-left for depth separation
    const rimLight = new THREE.DirectionalLight(0x6c8cff, 0.65);
    rimLight.position.set(-6.0, 4.5, -3.5);
    this.scene.add(rimLight);
  }

  private buildPianoCabinetAndAction(): void {
    const pianoGroup = new THREE.Group();
    this.scene.add(pianoGroup);

    const totalW = KEYBOARD_TOTAL_WIDTH;

    // Materials
    const ebonyMat = new THREE.MeshStandardMaterial({
      color: 0x0e0e13,
      roughness: 0.16,
      metalness: 0.18,
    });
    const spruceBackMat = new THREE.MeshStandardMaterial({
      color: 0x3b2414,
      roughness: 0.72,
      metalness: 0.05,
    });
    const mapleWoodMat = new THREE.MeshStandardMaterial({
      color: 0xd3b17e,
      roughness: 0.54,
      metalness: 0.04,
    });
    const darkWoodMat = new THREE.MeshStandardMaterial({
      color: 0x5c361e,
      roughness: 0.58,
      metalness: 0.05,
    });
    const feltCreamMat = new THREE.MeshStandardMaterial({
      color: 0xf0e7d4,
      roughness: 0.9,
      metalness: 0.0,
    });
    const crimsonFeltMat = new THREE.MeshStandardMaterial({
      color: 0x8b1c1c,
      roughness: 0.95,
      metalness: 0.0,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xcfa44e,
      roughness: 0.24,
      metalness: 0.88,
    });
    const chromePinMat = new THREE.MeshStandardMaterial({
      color: 0xb8bcc6,
      roughness: 0.25,
      metalness: 0.85,
    });

    // 1. Keybed base & front ebony apron
    const keybed = new THREE.Mesh(
      new THREE.BoxGeometry(totalW + 0.88, 0.42, WHITE_KEY_LENGTH + 1.55),
      ebonyMat,
    );
    keybed.position.set(0, -0.38, 0.15);
    keybed.receiveShadow = true;
    pianoGroup.add(keybed);

    // Left & Right polished ebony cheek blocks
    const cheekGeo = new THREE.BoxGeometry(0.42, 0.58, WHITE_KEY_LENGTH + 0.5);
    const leftCheek = new THREE.Mesh(cheekGeo, ebonyMat);
    leftCheek.position.set(-totalW / 2 - 0.23, 0.02, 0.6);
    leftCheek.castShadow = true;
    leftCheek.receiveShadow = true;
    pianoGroup.add(leftCheek);

    const rightCheek = new THREE.Mesh(cheekGeo, ebonyMat);
    rightCheek.position.set(totalW / 2 + 0.23, 0.02, 0.6);
    rightCheek.castShadow = true;
    rightCheek.receiveShadow = true;
    pianoGroup.add(rightCheek);

    // Tall open-front upright side wings & brass pinstripe trim
    const wingGeo = new THREE.BoxGeometry(0.28, 3.4, 1.4);
    for (const side of [-1, 1]) {
      const wing = new THREE.Mesh(wingGeo, ebonyMat);
      wing.position.set(side * (totalW / 2 + 0.3), 1.4, -0.78);
      wing.receiveShadow = true;
      pianoGroup.add(wing);

      const trim = new THREE.Mesh(new THREE.BoxGeometry(0.03, 3.35, 0.04), brassMat);
      trim.position.set(side * (totalW / 2 + 0.16), 1.4, -0.08);
      pianoGroup.add(trim);
    }

    // Warm spruce soundboard & iron-frame backplate
    const soundboard = new THREE.Mesh(new THREE.BoxGeometry(totalW + 0.5, 3.5, 0.12), spruceBackMat);
    soundboard.position.set(0, 1.45, -1.38);
    soundboard.receiveShadow = true;
    pianoGroup.add(soundboard);

    // Crimson felt rail behind keys
    const feltStrip = new THREE.Mesh(new THREE.BoxGeometry(totalW + 0.06, 0.07, 0.08), crimsonFeltMat);
    feltStrip.position.set(0, 0.03, -0.02);
    pianoGroup.add(feltStrip);

    // Gleaming Brass Hammer-Rest Rail + Mounting Brackets (signature OpenPiano visual anchor!)
    const mainBrassRail = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.055, totalW + 0.3, 18),
      brassMat,
    );
    mainBrassRail.rotation.z = Math.PI / 2;
    mainBrassRail.position.set(0, 1.38, -0.58);
    mainBrassRail.castShadow = true;
    pianoGroup.add(mainBrassRail);

    const lowerActionRail = new THREE.Mesh(new THREE.BoxGeometry(totalW + 0.2, 0.11, 0.14), darkWoodMat);
    lowerActionRail.position.set(0, 0.62, -0.74);
    pianoGroup.add(lowerActionRail);

    const upperBrassTrim = new THREE.Mesh(
      new THREE.CylinderGeometry(0.032, 0.032, totalW + 0.3, 14),
      brassMat,
    );
    upperBrassTrim.rotation.z = Math.PI / 2;
    upperBrassTrim.position.set(0, 2.22, -0.92);
    pianoGroup.add(upperBrassTrim);

    // Brass rail bolts along the action bar
    for (let i = -3; i <= 3; i++) {
      const bolt = new THREE.Mesh(new THREE.SphereGeometry(0.068, 12, 10), brassMat);
      bolt.position.set(i * 1.85, 1.38, -0.53);
      pianoGroup.add(bolt);
    }

    // Shimmering Vertical Metallic Strings (InstancedMesh — 1 draw call!)
    const stringCount = 132;
    const stringGeo = new THREE.CylinderGeometry(0.008, 0.008, 3.2, 5);
    const stringMat = new THREE.MeshStandardMaterial({
      color: 0xd9b36c,
      roughness: 0.25,
      metalness: 0.92,
    });
    const stringsMesh = new THREE.InstancedMesh(stringGeo, stringMat, stringCount);
    for (let i = 0; i < stringCount; i++) {
      const t = i / (stringCount - 1);
      const sx = -totalW / 2 + t * totalW;
      // Subtle realistic bass overstringing diagonal tilt on left third
      const tilt = t < 0.32 ? -0.14 * (1 - t / 0.32) : 0.02;
      this.dummyObj.position.set(sx, 1.55, -1.22);
      this.dummyObj.rotation.set(0, 0, tilt);
      this.dummyObj.scale.set(1, 1, 1);
      this.dummyObj.updateMatrix();
      stringsMesh.setMatrixAt(i, this.dummyObj.matrix);
    }
    stringsMesh.instanceMatrix.needsUpdate = true;
    pianoGroup.add(stringsMesh);

    // 2. All 88 Articulated Keys + Wooden Levers + Felt Hammers
    const { keys } = getPiano3DKeySpecs();

    const whiteKeyGeo = new THREE.BoxGeometry(WHITE_KEY_WIDTH, WHITE_KEY_HEIGHT, WHITE_KEY_LENGTH);
    const blackKeyGeo = new THREE.BoxGeometry(BLACK_KEY_WIDTH, BLACK_KEY_HEIGHT, BLACK_KEY_LENGTH);
    const leverGeo = new THREE.BoxGeometry(0.11, 0.075, 0.64);
    const pinGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.09, 6);
    const shankGeo = new THREE.CylinderGeometry(0.016, 0.018, 0.66, 6);
    const hammerCoreGeo = new THREE.BoxGeometry(0.095, 0.14, 0.16);
    const hammerFeltGeo = new THREE.CylinderGeometry(0.085, 0.07, 0.105, 10);

    for (const spec of keys) {
      // Key Pivot located at rear hinge (z = 0)
      const pivot = new THREE.Group();
      pivot.position.set(spec.x, spec.isBlack ? 0.04 : -WHITE_KEY_HEIGHT / 2, 0);
      pianoGroup.add(pivot);

      const baseColor = new THREE.Color(spec.isBlack ? 0x16171d : 0xf4efe4);
      const material = new THREE.MeshStandardMaterial({
        color: baseColor.clone(),
        roughness: spec.isBlack ? 0.24 : 0.18,
        metalness: spec.isBlack ? 0.14 : 0.04,
        emissive: new THREE.Color(0x000000),
        emissiveIntensity: 0,
      });

      const mesh = new THREE.Mesh(spec.isBlack ? blackKeyGeo : whiteKeyGeo, material);
      mesh.position.set(
        0,
        spec.isBlack ? spec.topY - BLACK_KEY_HEIGHT / 2 - 0.04 : 0,
        spec.centerZ,
      );
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData = { midi: spec.midi };
      pivot.add(mesh);
      this.pickableMeshes.push(mesh);

      // Exposed wooden key lever behind hinge (tilts up when front dips!)
      const leverPivot = new THREE.Group();
      leverPivot.position.set(spec.x, -0.02, -0.04);
      pianoGroup.add(leverPivot);

      const lever = new THREE.Mesh(leverGeo, mapleWoodMat);
      lever.position.set(0, 0, -0.32);
      lever.receiveShadow = true;
      leverPivot.add(lever);

      const pin = new THREE.Mesh(pinGeo, chromePinMat);
      pin.position.set(0, 0.055, -0.18);
      leverPivot.add(pin);

      // Exposed Upright Felt Hammer Assembly (pivots back to strike strings!)
      const registerNorm = (spec.midi - 21) / 87;
      const hammerY = 0.72 + registerNorm * 0.18;
      const hammerPivot = new THREE.Group();
      hammerPivot.position.set(spec.x, hammerY, -0.74);
      pianoGroup.add(hammerPivot);

      const shank = new THREE.Mesh(shankGeo, mapleWoodMat);
      shank.position.set(0, 0.34, 0);
      hammerPivot.add(shank);

      const core = new THREE.Mesh(hammerCoreGeo, darkWoodMat);
      core.position.set(0, 0.68, -0.02);
      hammerPivot.add(core);

      const feltHead = new THREE.Mesh(hammerFeltGeo, feltCreamMat);
      feltHead.rotation.z = Math.PI / 2;
      const feltScale = 1.15 - registerNorm * 0.32;
      feltHead.scale.set(feltScale, 1, feltScale);
      feltHead.position.set(0, 0.74, -0.06);
      feltHead.castShadow = true;
      hammerPivot.add(feltHead);

      // Natural rest tilt forward
      hammerPivot.rotation.x = 0.22;

      this.keyActors.set(spec.midi, {
        spec,
        pivot,
        mesh,
        material,
        baseColor,
        leverPivot,
        hammerPivot,
        dip: 0,
        targetDip: 0,
        hammerAngle: 0,
        hammerVel: 0,
        wasActive: false,
      });
    }
  }

  private buildDustMotes(): THREE.Points {
    const count = 90;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 14;
      positions[i * 3 + 1] = 0.3 + Math.random() * 4.5;
      positions[i * 3 + 2] = -1.2 + Math.random() * 5.2;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xffdf9e,
      size: 0.045,
      transparent: true,
      opacity: 0.36,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    return new THREE.Points(geo, mat);
  }

  adjustOrbit(dx: number, dy: number): void {
    this.userOrbitYaw = Math.max(-0.55, Math.min(0.55, this.userOrbitYaw - dx * 0.004));
    this.userOrbitPitch = Math.max(-0.32, Math.min(0.38, this.userOrbitPitch - dy * 0.003));
  }

  resetOrbit(): void {
    this.userOrbitYaw = 0;
    this.userOrbitPitch = 0;
  }

  hitTestKey(clientX: number, clientY: number): number | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickableMeshes, false);
    if (hits.length === 0) return null;
    const midi = hits[0].object.userData?.midi;
    return typeof midi === 'number' ? midi : null;
  }

  resize(width: number, height: number): void {
    if (this.disposed || width <= 0 || height <= 0) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  renderFrame(input: Stage3DFrameInput): void {
    if (this.disposed) return;

    const {
      song,
      currentTimeSec,
      transpose,
      hands,
      handSplitMode,
      noteColorMode,
      leftHandColor,
      rightHandColor,
      show3dHands,
      show3dWaterfall,
      cameraPreset,
      manualPressedMidis,
      waitingMidis,
      isPlaying,
    } = input;

    const dt = Math.min(0.05, Math.max(0.001, input.dtSec));
    this.totalTime += dt;

    // 1. Collect active, upcoming (for hand anticipation), and waterfall notes via O(log N) binary search
    const fingerMap = show3dHands
      ? computeSongFingerings(song, handSplitMode, transpose)
      : null;

    const activeMidiColors = new Map<number, string>();
    const activeMidiVelocities = new Map<number, number>();

    interface HandTarget {
      midi: number;
      spec: Key3DSpec;
      finger: FingerNumber;
      press: number; // 0..1
      weight: number;
    }
    const leftTargets: HandTarget[] = [];
    const rightTargets: HandTarget[] = [];

    const windowStart = currentTimeSec - 0.04;
    const windowEnd = currentTimeSec + WATERFALL_LOOKAHEAD_SEC + 0.15;
    const searchTime = windowStart - 10;

    let lo = 0;
    let hi = song.notes.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (song.notes[mid].startTimeSec < searchTime) lo = mid + 1;
      else hi = mid;
    }

    const { byMidi } = getPiano3DKeySpecs();
    let wfCount = 0;
    let glowCount = 0;
    let activeXSum = 0;
    let activeXCount = 0;

    for (let i = lo; i < song.notes.length; i++) {
      const note = song.notes[i];
      if (note.startTimeSec > windowEnd) break;
      const noteEnd = note.startTimeSec + note.durationSec;
      if (noteEnd < windowStart) continue;

      const effectiveHand = resolveEffectiveHand(note, handSplitMode);
      const visible = effectiveHand === 'left' ? hands.left.visual : hands.right.visual;
      if (!visible) continue;

      const pitchedMidi = clampMidi(note.midi + transpose);
      const spec = byMidi.get(pitchedMidi);
      if (!spec) continue;

      const colorHex = resolveNoteBarColor(
        pitchedMidi,
        effectiveHand,
        noteColorMode,
        leftHandColor,
        rightHandColor,
      );

      const isHit = note.startTimeSec <= currentTimeSec && noteEnd > currentTimeSec;
      const timeUntil = note.startTimeSec - currentTimeSec;

      if (isHit) {
        activeMidiColors.set(pitchedMidi, colorHex);
        activeMidiVelocities.set(pitchedMidi, Math.max(activeMidiVelocities.get(pitchedMidi) ?? 0, note.velocity));
        activeXSum += spec.x;
        activeXCount++;
      }

      // Feed 3D Hand targets (active notes + 240ms anticipation glide!)
      if (show3dHands && fingerMap && (isHit || (timeUntil > 0 && timeUntil <= 0.24))) {
        const finger = fingerMap.get(note.id) ?? 3;
        const press = isHit ? 1.0 : Math.max(0, 1 - timeUntil / 0.24) * 0.35;
        const weight = isHit ? 1.5 : 0.75 * (1 - timeUntil / 0.24);
        const list = effectiveHand === 'left' ? leftTargets : rightTargets;
        list.push({ midi: pitchedMidi, spec, finger, press, weight });
      }

      // Populate 3D Glowing Waterfall InstancedMesh
      if (show3dWaterfall && wfCount < MAX_WATERFALL_INSTANCES) {
        const yBottomRaw = WATERFALL_BASE_Y + (note.startTimeSec - currentTimeSec) * (WATERFALL_MAX_HEIGHT / WATERFALL_LOOKAHEAD_SEC);
        const yTopRaw = WATERFALL_BASE_Y + (noteEnd - currentTimeSec) * (WATERFALL_MAX_HEIGHT / WATERFALL_LOOKAHEAD_SEC);
        const yBottom = Math.max(WATERFALL_BASE_Y, yBottomRaw);
        const yTop = Math.min(WATERFALL_BASE_Y + WATERFALL_MAX_HEIGHT, yTopRaw);
        const h = yTop - yBottom;
        if (h > 0.025) {
          const barW = spec.isBlack ? BLACK_KEY_WIDTH * 0.92 : WHITE_KEY_WIDTH * 0.84;
          const barD = spec.isBlack ? 0.085 : 0.072;
          const barZ = spec.isBlack ? WATERFALL_Z + 0.05 : WATERFALL_Z;
          this.dummyObj.position.set(spec.x, yBottom + h / 2, barZ);
          this.dummyObj.rotation.set(0, 0, 0);
          this.dummyObj.scale.set(barW, h, barD);
          this.dummyObj.updateMatrix();
          this.waterfallMesh.setMatrixAt(wfCount, this.dummyObj.matrix);

          this.tmpColor.set(colorHex);
          if (spec.isBlack) this.tmpColor.multiplyScalar(0.84);
          this.waterfallMesh.setColorAt(wfCount, this.tmpColor);
          wfCount++;
        }
      }
    }

    this.waterfallMesh.count = show3dWaterfall ? wfCount : 0;
    this.waterfallMesh.visible = show3dWaterfall;
    if (show3dWaterfall && wfCount > 0) {
      this.waterfallMesh.instanceMatrix.needsUpdate = true;
      if (this.waterfallMesh.instanceColor) this.waterfallMesh.instanceColor.needsUpdate = true;
    }

    // 2. Update 88 Piano Keys + Wooden Levers + Felt Hammers Physics + Contact Glows
    const keyLerp = 1 - Math.exp(-34 * dt);
    const leverLerp = 1 - Math.exp(-28 * dt);

    for (const actor of this.keyActors.values()) {
      const midi = actor.spec.midi;
      const manual = manualPressedMidis.has(midi);
      const waiting = waitingMidis.has(midi);
      const hitColor = activeMidiColors.get(midi);
      const isActive = Boolean(hitColor || manual);

      // Trigger hammer strike impulse on rising edge
      if (isActive && !actor.wasActive) {
        const vel = activeMidiVelocities.get(midi) ?? 0.8;
        actor.hammerVel = -11.5 - vel * 6.5; // fast strike toward strings (-X rotation)
      }
      actor.wasActive = isActive;

      // Key dip physics
      actor.targetDip = isActive ? 1 : 0;
      actor.dip = lerp(actor.dip, actor.targetDip, keyLerp);
      const dipAngle = actor.dip * (actor.spec.isBlack ? 0.052 : 0.062);
      actor.pivot.rotation.x = dipAngle;

      // Wooden key lever tilts up inside open-front cabinet
      actor.leverPivot.rotation.x = lerp(actor.leverPivot.rotation.x, -actor.dip * 0.14, leverLerp);

      // Hammer elastic rebound physics
      if (actor.hammerAngle !== 0 || actor.hammerVel !== 0) {
        actor.hammerAngle += actor.hammerVel * dt;
        // Hit strings at -0.58 rad -> bounce cleanly back
        if (actor.hammerAngle < -0.58) {
          actor.hammerAngle = -0.58;
          actor.hammerVel = Math.abs(actor.hammerVel) * 0.42 + 4.5;
        }
        // Spring gravity returns hammer to rest (0)
        actor.hammerVel += -actor.hammerAngle * 42 * dt - actor.hammerVel * 7.2 * dt;
        if (Math.abs(actor.hammerAngle) < 0.002 && Math.abs(actor.hammerVel) < 0.02) {
          actor.hammerAngle = 0;
          actor.hammerVel = 0;
        }
      }
      actor.hammerPivot.rotation.x = 0.22 + actor.hammerAngle;

      // Key material emissive feedback
      if (manual) {
        actor.material.color.setHex(0xa78bfa);
        actor.material.emissive.setHex(0x6d28d9);
        actor.material.emissiveIntensity = 0.55;
      } else if (waiting) {
        actor.material.color.setHex(0xfde047);
        actor.material.emissive.setHex(0xd97706);
        actor.material.emissiveIntensity = 0.65;
      } else if (hitColor) {
        this.tmpColor.set(hitColor);
        actor.material.color.copy(actor.baseColor).lerp(this.tmpColor, actor.spec.isBlack ? 0.72 : 0.58);
        actor.material.emissive.copy(this.tmpColor);
        actor.material.emissiveIntensity = 0.48;
      } else {
        actor.material.color.copy(actor.baseColor);
        actor.material.emissive.setHex(0x000000);
        actor.material.emissiveIntensity = 0;
      }

      // Impact glow pad at keybed contact line
      if ((hitColor || manual || waiting) && glowCount < 88) {
        this.dummyObj.position.set(actor.spec.x, WATERFALL_BASE_Y + 0.06, WATERFALL_Z + 0.04);
        this.dummyObj.rotation.set(0, 0, 0);
        this.dummyObj.scale.set(actor.spec.width * 1.45, 0.34, 1);
        this.dummyObj.updateMatrix();
        this.impactGlowMesh.setMatrixAt(glowCount, this.dummyObj.matrix);
        this.tmpColor.set(waiting ? '#fbbf24' : manual ? '#a78bfa' : hitColor || '#22d3ee');
        this.impactGlowMesh.setColorAt(glowCount, this.tmpColor);
        glowCount++;
      }
    }

    this.impactGlowMesh.count = glowCount;
    if (glowCount > 0) {
      this.impactGlowMesh.instanceMatrix.needsUpdate = true;
      if (this.impactGlowMesh.instanceColor) this.impactGlowMesh.instanceColor.needsUpdate = true;
    }

    // 3. Animate Articulated 3D Left & Right Pianist Hands
    this.leftHandRig.root.visible = show3dHands && hands.left.visual;
    this.rightHandRig.root.visible = show3dHands && hands.right.visual;
    if (show3dHands) {
      this.updateHandRig(this.leftHandRig, leftTargets, dt);
      this.updateHandRig(this.rightHandRig, rightTargets, dt);
    }

    // 4. Gentle Studio Dust Mote Drift
    this.dustPoints.rotation.y = this.totalTime * 0.014;
    this.dustPoints.position.y = Math.sin(this.totalTime * 0.35) * 0.08;

    // 5. Camera Director & Smooth Damped Camera Tracking
    if (activeXCount > 0) {
      this.activeCentroidX = lerp(this.activeCentroidX, activeXSum / activeXCount, 1 - Math.exp(-2.2 * dt));
    }

    let chosenView: Exclude<Camera3DPreset, 'auto'>;
    if (cameraPreset === 'auto') {
      if (isPlaying) this.directorElapsed += dt;
      const idx = Math.floor(this.directorElapsed / 9.5) % AUTO_DIRECTOR_SEQUENCE.length;
      chosenView = AUTO_DIRECTOR_SEQUENCE[idx];
    } else {
      chosenView = cameraPreset;
    }

    const basePreset = CAMERA_VIEWS[chosenView];
    const desiredTarget = basePreset.target.clone();
    const desiredPos = basePreset.pos.clone();

    // Subtle musical phrasing drift + follow active hand register in Auto & Angle views
    const trackWeight = chosenView === 'overhead' ? 0.14 : 0.32;
    const clampedTrackX = Math.max(-2.6, Math.min(2.6, this.activeCentroidX * trackWeight));
    desiredTarget.x += clampedTrackX;
    desiredPos.x += clampedTrackX * 0.85;

    if (cameraPreset === 'auto' && isPlaying) {
      desiredPos.x += Math.sin(this.totalTime * 0.28) * 0.42;
      desiredPos.y += Math.cos(this.totalTime * 0.22) * 0.12;
    }

    // Apply subtle interactive user drag orbit offset
    if (Math.abs(this.userOrbitYaw) > 0.001 || Math.abs(this.userOrbitPitch) > 0.001) {
      const offset = desiredPos.clone().sub(desiredTarget);
      const spherical = new THREE.Spherical().setFromVector3(offset);
      spherical.theta += this.userOrbitYaw;
      spherical.phi = Math.max(0.25, Math.min(Math.PI * 0.48, spherical.phi + this.userOrbitPitch));
      offset.setFromSpherical(spherical);
      desiredPos.copy(desiredTarget).add(offset);
    }

    // Responsive aspect pull-back so narrow portrait phones still see full active octaves cleanly
    const aspect = this.camera.aspect || 1.6;
    if (aspect < 1.15) {
      const pull = 1 + (1.15 - aspect) * 0.65;
      const offset = desiredPos.clone().sub(desiredTarget).multiplyScalar(pull);
      desiredPos.copy(desiredTarget).add(offset);
    }

    const camAlpha = 1 - Math.exp(-3.4 * dt);
    this.currentCamPos.lerp(desiredPos, camAlpha);
    this.currentCamTarget.lerp(desiredTarget, camAlpha);
    this.currentFov = lerp(this.currentFov, basePreset.fov, camAlpha);

    this.camera.position.copy(this.currentCamPos);
    this.camera.lookAt(this.currentCamTarget);
    if (Math.abs(this.camera.fov - this.currentFov) > 0.05) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    this.renderer.render(this.scene, this.camera);
  }

  private updateHandRig(
    rig: HandRig3D,
    targets: Array<{ spec: Key3DSpec; finger: FingerNumber; press: number; weight: number }>,
    dt: number,
  ): void {
    const posLerp = 1 - Math.exp(-15 * dt);
    const fingerLerp = 1 - Math.exp(-26 * dt);

    let desiredX = rig.currentX;
    let desiredY = 0.44;
    let desiredZ = 1.38;
    let desiredRoll = 0;

    const fingerTargetByNum = new Map<
      FingerNumber,
      { spec: Key3DSpec; press: number }
    >();

    if (targets.length > 0) {
      let wxSum = 0;
      let wSum = 0;
      let blackWeight = 0;

      for (const t of targets) {
        const fRig = rig.fingers[t.finger - 1];
        if (!fRig) continue;
        // Desired wrist X puts this finger's resting X right over the target key!
        const idealWristX = t.spec.x - fRig.restLocalX;
        wxSum += idealWristX * t.weight;
        wSum += t.weight;
        if (t.spec.isBlack) blackWeight += t.weight;

        const existing = fingerTargetByNum.get(t.finger);
        if (!existing || t.press > existing.press) {
          fingerTargetByNum.set(t.finger, { spec: t.spec, press: t.press });
        }
      }

      if (wSum > 0) {
        desiredX = wxSum / wSum;
        const blackRatio = blackWeight / wSum;
        desiredZ = lerp(1.36, 1.04, blackRatio);
        desiredY = lerp(0.41, 0.49, blackRatio);
        // Subtle ergonomic wrist tilt toward active outer fingers
        const avgDiff =
          targets.reduce((acc, t) => acc + (t.spec.x - desiredX), 0) / targets.length;
        desiredRoll = Math.max(-0.16, Math.min(0.16, -avgDiff * 0.14));
      }
    }

    // Prevent Left & Right wrists from clipping into each other
    rig.currentX = lerp(rig.currentX, desiredX, posLerp);
    rig.currentY = lerp(rig.currentY, desiredY, posLerp);
    rig.currentZ = lerp(rig.currentZ, desiredZ, posLerp);
    rig.currentRoll = lerp(rig.currentRoll, desiredRoll, posLerp);

    rig.root.position.set(rig.currentX, rig.currentY, rig.currentZ);
    rig.wristPivot.rotation.z = rig.currentRoll;

    for (const f of rig.fingers) {
      const target = fingerTargetByNum.get(f.fingerNum);
      const desiredPress = target ? target.press : 0;
      const desiredSpread = target
        ? Math.max(-0.28, Math.min(0.28, target.spec.x - (rig.currentX + f.restLocalX)))
        : 0;
      const desiredReachZ = target && target.spec.isBlack ? -0.14 : 0;

      f.pressAmount = lerp(f.pressAmount, desiredPress, fingerLerp);
      f.spreadOffset = lerp(f.spreadOffset, desiredSpread, fingerLerp);
      f.reachZ = lerp(f.reachZ, desiredReachZ, fingerLerp);

      f.mcpPivot.position.x = f.restLocalX + f.spreadOffset;
      f.mcpPivot.position.z = f.restLocalZ + f.reachZ;

      const baseMcp = f.fingerNum === 1 ? -0.16 : -0.2;
      const basePip = f.fingerNum === 1 ? -0.22 : -0.56;
      const pressDipMcp = f.fingerNum === 1 ? -0.26 : -0.34;
      const pressPip = f.fingerNum === 1 ? -0.18 : -0.12;

      f.mcpPivot.rotation.x = baseMcp + f.pressAmount * pressDipMcp;
      f.pipPivot.rotation.x = basePip + f.pressAmount * pressPip;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) {
        (obj as THREE.Mesh).geometry.dispose();
      }
      const mat = (obj as THREE.Mesh).material;
      if (Array.isArray(mat)) {
        mat.forEach((m) => m.dispose());
      } else if (mat) {
        mat.dispose();
      }
    });
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
