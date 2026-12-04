import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export type CameraView = 'threeQuarter' | 'front' | 'side' | 'back' | 'end';

const VIEW_TARGET: Record<CameraView, [number, number, number]> = {
  threeQuarter: [0.62, 0.18, 0.82],
  front: [0, 0, 1],
  side: [1, 0, 0],
  back: [0, 0, -1],
  end: [0, 0, 1],
};

function makeGlowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createRadialGradient(256, 256, 10, 256, 256, 256);
  gradient.addColorStop(0, 'rgba(124, 165, 190, 0.44)');
  gradient.addColorStop(0.4, 'rgba(92, 126, 150, 0.18)');
  gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 512, 512);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class StudioScene {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly controls: OrbitControls;
  readonly keyLight: THREE.DirectionalLight;
  private readonly floor: THREE.Mesh;
  private readonly ring: THREE.Mesh;
  private readonly seatGuide = new THREE.Group();
  private readonly seatGeometry = new THREE.BoxGeometry();
  private readonly seatMaterial = new THREE.MeshStandardMaterial({ color: 0x47505a, roughness: 0.94 });
  private readonly seatTop = new THREE.Mesh(this.seatGeometry, this.seatMaterial);
  private readonly seatPost = new THREE.Mesh(this.seatGeometry, this.seatMaterial);
  private seated = false;
  private readonly glow: THREE.Mesh;
  private readonly hemi: THREE.HemisphereLight;
  private readonly fill: THREE.DirectionalLight;
  private readonly rim: THREE.DirectionalLight;
  private readonly frontFill: THREE.DirectionalLight;
  private frameHeight = 1.78;
  private readonly frameTarget = new THREE.Vector3(0, 0.93, 0);
  private detailViews?: Record<CameraView, THREE.Vector3>;
  private detailUp?: Partial<Record<CameraView, THREE.Vector3>>;
  private readonly detailKey = new THREE.DirectionalLight(0xffeedc, 2.15);
  private readonly detailLights: THREE.Light[] = [];
  private detailParts: THREE.Object3D[] = [];
  private viewTween: { from: THREE.Vector3; to: THREE.Vector3; targetFrom: THREE.Vector3; targetTo: THREE.Vector3; t: number } | null = null;
  private activeView: CameraView = 'threeQuarter';
  private floorVisible = true;

  constructor(private readonly host: HTMLElement, figureLightingInDetails = false) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(host.clientWidth || window.innerWidth, host.clientHeight || window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.16;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x000000, 0);
    host.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(
      33,
      (host.clientWidth || window.innerWidth) / (host.clientHeight || window.innerHeight),
      0.04,
      80,
    );
    this.camera.position.set(1.95, 1.3, 2.65);
    // A wrist-local view may look up at the palm. Camera-relative soft light
    // keeps its pads readable while orbiting either hand.
    const detailKey = this.detailKey;
    const detailFill = new THREE.DirectionalLight(0xd9e6f4, 0.72);
    detailKey.castShadow = true;
    detailKey.shadow.mapSize.set(1024, 1024);
    detailKey.shadow.camera.near = 0.03; detailKey.shadow.camera.far = 6;
    detailKey.shadow.normalBias = 0.00045; detailKey.shadow.bias = -0.00008;
    detailKey.position.set(-1.5, 2.2, 1); detailFill.position.set(1.9, 0.15, 0.8);
    for (const light of [detailKey, detailFill]) {
      light.layers.set(1); light.target.position.set(0, 0, -1);
      this.camera.add(light, light.target);
    }
    const detailAmbient = new THREE.AmbientLight(0xe3ded9, 0.56);
    detailAmbient.layers.set(1);
    this.detailLights.push(detailKey, detailFill, detailAmbient);
    this.scene.add(this.camera, detailAmbient);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 0.96, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.18;
    this.controls.maxDistance = 8;
    this.controls.maxPolarAngle = Math.PI * 0.54;
    this.controls.enablePan = true;
    this.controls.panSpeed = 0.7;
    this.controls.rotateSpeed = 0.7;
    this.controls.zoomSpeed = 0.8;
    this.controls.update();

    this.hemi = new THREE.HemisphereLight(0xc7d3e1, 0x9a8b7e, 1.32);
    this.scene.add(this.hemi);

    this.keyLight = new THREE.DirectionalLight(0xffe4cf, 2.65);
    this.keyLight.position.set(-3.2, 4.7, 3.6);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.left = -3;
    this.keyLight.shadow.camera.right = 3;
    this.keyLight.shadow.camera.top = 4;
    this.keyLight.shadow.camera.bottom = -1;
    this.keyLight.shadow.camera.near = 0.4;
    this.keyLight.shadow.camera.far = 14;
    this.keyLight.shadow.bias = -0.00025;
    this.keyLight.shadow.normalBias = 0.012;
    this.scene.add(this.keyLight);

    this.fill = new THREE.DirectionalLight(0xb4c6dc, 1.35);
    this.fill.position.set(4.2, 2.4, 2.6);
    this.scene.add(this.fill);

    this.rim = new THREE.DirectionalLight(0xd2e0fa, 1.55);
    this.rim.position.set(1.0, 3.8, -4.4);
    this.scene.add(this.rim);

    // A soft frontal fill keeps the face readable without flattening it.
    this.frontFill = new THREE.DirectionalLight(0xffe8d1, 0.55);
    this.frontFill.position.set(0.2, 2.2, 4.2);
    this.scene.add(this.frontFill);

    this.scene.fog = new THREE.FogExp2(0x0d1115, 0.055);

    this.floor = new THREE.Mesh(
      new THREE.CircleGeometry(7, 96),
      new THREE.MeshStandardMaterial({ color: 0x191f25, roughness: 0.93, metalness: 0.04 }),
    );
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = -0.003;
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);

    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.702, 0.712, 96),
      new THREE.MeshBasicMaterial({ color: 0x4a525b, transparent: true, opacity: 0.55, depthWrite: false }),
    );
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.001;
    this.scene.add(this.ring);
    this.seatGuide.add(this.seatTop, this.seatPost);
    this.seatGuide.visible = false;
    this.seatTop.receiveShadow = true;
    this.scene.add(this.seatGuide);

    const glow = new THREE.Mesh(
      new THREE.PlaneGeometry(5.6, 4.4),
      new THREE.MeshBasicMaterial({
        map: makeGlowTexture(),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    glow.position.set(0, 1.6, -2.9);
    glow.material.opacity = 0.8;
    this.glow = glow;
    this.scene.add(glow);
    this.setFigureLighting(figureLightingInDetails);

    this.setView('threeQuarter', true);
    this.controls.addEventListener('start', () => { this.viewTween = null; });
  }

  get activeCameraView(): CameraView {
    return this.activeView;
  }

  setFigureLighting(enabled: boolean) {
    for (const light of this.detailLights) {
      if (enabled) light.layers.disable(1); else light.layers.enable(1);
    }
    for (const item of [this.keyLight, this.hemi, this.fill, this.rim, this.frontFill, this.floor, this.ring, this.glow]) {
      if (enabled) item.layers.enable(1); else item.layers.disable(1);
    }
  }

  setView(view: CameraView, instant = false): void {
    if (view === 'end' && !this.detailViews) view = 'threeQuarter';
    this.activeView = view;
    for (const part of this.detailParts) {
      const behindWrist = view === 'end' && this.detailUp?.end && /^(body\.arm|outfit\.sleeve)\./.test(part.name);
      if (behindWrist) part.layers.disable(1); else part.layers.enable(1);
    }
    this.camera.up.set(0, 1, 0);
    const up = this.detailUp?.[view];
    if (up) this.camera.up.copy(up);
    const distance = this.frameHeight * 2.17;
    const dir = VIEW_TARGET[view];
    const target = this.frameTarget.clone();
    const position = new THREE.Vector3(
      dir[0] * distance,
      dir[1] * this.frameHeight,
      dir[2] * distance,
    ).add(target);
    if (this.detailViews) position.copy(this.detailViews[view]).normalize().multiplyScalar(distance).add(target);
    if (instant) {
      this.camera.position.copy(position);
      this.controls.target.copy(target);
      this.controls.update();
      this.viewTween = null;
      return;
    }
    this.viewTween = {
      from: this.camera.position.clone(),
      to: position,
      targetFrom: this.controls.target.clone(),
      targetTo: target,
      t: 0,
    };
  }

  setFrameHeight(height: number, center = new THREE.Vector3(0, height * 0.52, 0), detailViews?: Record<CameraView, THREE.Vector3>,
    detailParts: THREE.Object3D[] = [], detailUp?: Partial<Record<CameraView, THREE.Vector3>>): void {
    this.frameHeight = height;
    this.frameTarget.copy(center);
    this.detailViews = detailViews;
    this.detailUp = detailUp;
    if (detailViews) {
      const shadow = this.detailKey.shadow.camera, r = height * 0.92;
      shadow.left = shadow.bottom = -r; shadow.right = shadow.top = r;
      shadow.updateProjectionMatrix();
    }
    this.controls.maxPolarAngle = detailViews ? Math.PI - 0.015 : Math.PI * 0.54;
    for (const mesh of this.detailParts) mesh.layers.disable(1);
    this.detailParts = detailParts;
    for (const mesh of detailParts) mesh.layers.enable(1);
    this.camera.layers.set(detailViews ? 1 : 0);
    this.camera.near = detailViews ? 0.01 : 0.04;
    this.camera.updateProjectionMatrix();
  }

  setFloorVisible(visible: boolean): void {
    this.floorVisible = visible;
    this.floor.visible = visible;
    this.ring.visible = visible;
    this.glow.visible = visible;
    this.seatGuide.visible = visible && this.seated;
  }

  setSeatGuide(support?: { x: number; z: number; height: number; width: number; depth: number }): void {
    this.seated = !!support;
    this.seatGuide.visible = this.seated && this.floorVisible;
    if (!support) return;
    const { x, z, height, width, depth } = support;
    const thickness = width * 0.06;
    this.seatGuide.position.set(x, 0, z);
    this.seatTop.position.y = height - thickness / 2;
    this.seatTop.scale.set(width, thickness, depth);
    this.seatPost.position.y = (height - thickness) / 2;
    this.seatPost.scale.set(width * 0.14, height - thickness, depth * 0.45);
  }

  get floorIsVisible(): boolean {
    return this.floorVisible;
  }

  setTurntable(enabled: boolean): void {
    this.controls.autoRotate = enabled;
    this.controls.autoRotateSpeed = 0.9;
    if (enabled) this.viewTween = null;
  }

  get turntableEnabled(): boolean {
    return this.controls.autoRotate;
  }

  setQualityShadows(quality: 'low' | 'medium' | 'high'): void {
    this.keyLight.shadow.mapSize.set(
      quality === 'high' ? 2048 : quality === 'medium' ? 1024 : 512,
      quality === 'high' ? 2048 : quality === 'medium' ? 1024 : 512,
    );
    if (this.keyLight.shadow.map) {
      this.keyLight.shadow.map.dispose();
      this.keyLight.shadow.map = null;
    }
  }

  resize(): void {
    const width = this.host.clientWidth || window.innerWidth;
    const height = this.host.clientHeight || window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  update(dt: number): void {
    if (this.viewTween) {
      this.viewTween.t = Math.min(1, this.viewTween.t + dt / 0.38);
      const k = 1 - Math.pow(1 - this.viewTween.t, 3);
      this.camera.position.lerpVectors(this.viewTween.from, this.viewTween.to, k);
      this.controls.target.lerpVectors(this.viewTween.targetFrom, this.viewTween.targetTo, k);
      if (this.viewTween.t >= 1) this.viewTween = null;
    }
    this.controls.update(dt);
    if (this.detailViews) this.detailKey.target.position.z = -this.camera.position.distanceTo(this.controls.target);
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.controls.dispose();
    this.seatGeometry.dispose();
    this.seatMaterial.dispose();
    this.renderer.dispose();
    this.floor.geometry.dispose();
    (this.floor.material as THREE.Material).dispose();
    this.ring.geometry.dispose();
    (this.ring.material as THREE.Material).dispose();
    this.glow.geometry.dispose();
    (this.glow.material as THREE.MeshBasicMaterial).map?.dispose();
    (this.glow.material as THREE.Material).dispose();
  }
}
