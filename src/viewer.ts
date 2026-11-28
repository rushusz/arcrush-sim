// Three.js 뷰어: 흰 모형 위에 상태를 입힌다. 진행 중은 주황, 양생 중은 회색, 예정은 옅은 윤곽선.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { LoadedModel } from "./ifc";

export type ElementState = "hidden" | "active" | "curing" | "done";

const C = {
  bg: 0xf6f5f2, done: 0xf0efeb, glass: 0xbfcad0, active: 0xff7a1a, curing: 0xb9b5ab, highlight: 0xffb37a,
  edge: 0x4a4843, edgeGhost: 0xa9a59c, edgeActive: 0xa64300, grid: 0xe2e0da,
};

export class Viewer {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  model: LoadedModel | null = null;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2(99, 99);
  private hovered: number | null = null;
  private edges: THREE.LineSegments[] = [];
  private sun: THREE.DirectionalLight;
  private ground: THREE.Mesh;
  private soil: THREE.Mesh;
  private grid: THREE.GridHelper;
  onHover: ((expressID: number | null) => void) | null = null;
  showGhost = true;

  private matDone = new THREE.MeshLambertMaterial({ color: C.done, side: THREE.DoubleSide });
  private matGlass = new THREE.MeshLambertMaterial({ color: C.glass, side: THREE.DoubleSide, transparent: true, opacity: 0.38, depthWrite: false });
  private matActive = new THREE.MeshLambertMaterial({ color: C.active, side: THREE.DoubleSide });
  private matCuring = new THREE.MeshLambertMaterial({ color: C.curing, side: THREE.DoubleSide });
  private matHighlight = new THREE.MeshLambertMaterial({ color: C.highlight, side: THREE.DoubleSide });
  private lineDone = new THREE.LineBasicMaterial({ color: C.edge, transparent: true, opacity: 0.55 });
  private lineGhost = new THREE.LineBasicMaterial({ color: C.edgeGhost, transparent: true, opacity: 0.32 });
  private lineActive = new THREE.LineBasicMaterial({ color: C.edgeActive });

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene.background = new THREE.Color(C.bg);
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.1, 5000);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.02;

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xd8d4cc, 1.5));
    this.sun = new THREE.DirectionalLight(0xffffff, 1.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0005;
    this.scene.add(this.sun, this.sun.target);
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.16 }));
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = true;
    // 땅: 아래에 묻힌 기초가 흐리게 비친다
    this.soil = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: C.bg, transparent: true, opacity: 0.72, depthWrite: false }));
    this.soil.rotation.x = -Math.PI / 2;
    this.soil.renderOrder = 1;
    this.ground.renderOrder = 2;
    this.grid = new THREE.GridHelper(1, 1, C.grid, C.grid);
    this.scene.add(this.soil, this.ground, this.grid);

    canvas.addEventListener("pointermove", (e) => {
      const r = canvas.getBoundingClientRect();
      this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    });
    canvas.addEventListener("pointerleave", () => { this.pointer.set(99, 99); if (this.hovered != null) { this.hovered = null; this.onHover?.(null); } });

    const resize = () => {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    };
    new ResizeObserver(resize).observe(canvas);
    resize();
    this.renderer.setAnimationLoop(() => this.tick());
  }

  /** groundY: 땅의 높이. 주지 않으면 모델의 가장 낮은 곳 */
  setModel(m: LoadedModel, groundY?: number) {
    if (this.model) {
      this.scene.remove(this.model.group);
      for (const e of this.edges) e.geometry.dispose();
    }
    this.model = m;
    this.edges = [];
    for (const mesh of m.meshes) {
      mesh.castShadow = !mesh.userData.glass;
      mesh.receiveShadow = true;
      const line = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 28), this.lineDone);
      line.matrixAutoUpdate = false;
      line.matrix.copy(mesh.matrix);
      line.raycast = () => {};
      mesh.userData.edges = line;
      m.group.add(line);
      this.edges.push(line);
    }
    m.group.updateMatrixWorld(true);
    this.scene.add(m.group);

    const size = m.bbox.getSize(new THREE.Vector3());
    const center = m.bbox.getCenter(new THREE.Vector3());
    const radius = Math.max(size.x, size.y, size.z);
    // 바닥과 그림자
    const g = radius * 6;
    this.ground.scale.set(g, g, 1);
    const gy = groundY ?? m.bbox.min.y;
    this.ground.position.set(center.x, gy - 0.02, center.z);
    this.soil.scale.set(g, g, 1);
    this.soil.position.set(center.x, gy - 0.03, center.z);
    this.scene.remove(this.grid);
    const cell = radius > 60 ? 10 : radius > 25 ? 5 : 1;
    const div = Math.ceil((radius * 3) / cell);
    this.grid = new THREE.GridHelper(div * cell, div, C.grid, C.grid);
    this.grid.position.set(center.x, gy - 0.01, center.z);
    this.scene.add(this.grid);
    this.sun.position.copy(center).add(new THREE.Vector3(radius * 0.9, radius * 1.8, radius * 0.6));
    this.sun.target.position.copy(center);
    const sc = this.sun.shadow.camera;
    sc.left = -radius * 1.5; sc.right = radius * 1.5; sc.top = radius * 1.5; sc.bottom = -radius * 1.5;
    sc.near = 0.1; sc.far = radius * 6;
    sc.updateProjectionMatrix();
    this.camera.near = radius / 100;
    this.camera.far = radius * 60;
    this.resetView();
  }

  /** 기본 시점: 남동쪽 위에서 내려다보고, 모델이 화면에 꽉 차도록 거리를 맞춘다 */
  resetView() {
    if (!this.model) return;
    const sphere = this.model.bbox.getBoundingSphere(new THREE.Sphere());
    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * this.camera.aspect);
    const dist = (sphere.radius / Math.sin(Math.min(vFov, hFov) / 2)) * (this.camera.aspect < 1 ? 1.02 : 0.92);
    const dir = new THREE.Vector3(1, 0.5, 1).normalize();
    this.camera.position.copy(sphere.center).addScaledVector(dir, dist);
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(sphere.center);
    this.controls.update();
  }

  /** 요소마다 상태를 정해 재질을 입힌다 */
  apply(stateOf: (expressID: number) => ElementState, highlight?: ((expressID: number) => boolean) | null) {
    if (!this.model) return;
    for (const mesh of this.model.meshes) {
      const id = mesh.userData.expressID as number;
      const state = stateOf(id);
      const line = mesh.userData.edges as THREE.LineSegments;
      if (state === "hidden") {
        mesh.visible = false;
        line.visible = this.showGhost;
        line.material = this.lineGhost;
        continue;
      }
      mesh.visible = true;
      line.visible = true;
      const hl = highlight?.(id);
      if (hl) { mesh.material = this.matHighlight; line.material = this.lineActive; }
      else if (state === "active") { mesh.material = this.matActive; line.material = this.lineActive; }
      else if (state === "curing") { mesh.material = this.matCuring; line.material = this.lineDone; }
      else { mesh.material = mesh.userData.glass ? this.matGlass : this.matDone; line.material = this.lineDone; }
    }
  }

  /** 지금 화면을 PNG로 */
  snapshot(): string {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL("image/png");
  }

  private tick() {
    this.controls.update();
    if (this.model && this.pointer.x < 50) {
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const visible = this.model.meshes.filter((m) => m.visible);
      const hit = this.raycaster.intersectObjects(visible, false)[0];
      const id = hit ? (hit.object.userData.expressID as number) : null;
      if (id !== this.hovered) { this.hovered = id; this.onHover?.(id); }
    }
    this.renderer.render(this.scene, this.camera);
  }
}
