import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Pause, Play } from 'lucide-react';

function createKnurlBumpTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#555555';
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = '#d0d0d0';
  ctx.lineWidth = 2;
  const step = 12;
  for (let i = -256; i < 512; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 256, 256);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(i + 256, 0);
    ctx.lineTo(i, 256);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 1.5);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createMatteRubberRoughnessTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(128, 128);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 165 + Math.floor(Math.random() * 55);
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createHexPlateShape(radius: number): THREE.Shape {
  const shape = new THREE.Shape();
  const sides = 8;
  for (let i = 0; i < sides; i++) {
    const angle = (i / sides) * Math.PI * 2 + Math.PI / sides;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 12, 128, 128, 120);
  grad.addColorStop(0, 'rgba(10, 10, 10, 0.36)');
  grad.addColorStop(0.55, 'rgba(10, 10, 10, 0.14)');
  grad.addColorStop(1, 'rgba(10, 10, 10, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Composite multi-part PBR 3D dumbbell built with Three.js:
 * - LatheGeometry contoured chrome steel shaft with knurled grip sleeve
 * - ExtrudeGeometry beveled octagonal cast-iron/rubber plates
 * - Retaining collars, recessed rubber bumper rings, chrome end caps, lime accent trim
 * - Studio RoomEnvironment + warm key / cool hemisphere fill + contact shadow
 */
export function Dumbbell3DScene() {
  const mountRef = useRef<HTMLDivElement>(null);
  const pausedRef = useRef(false);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    pausedRef.current = reducedMotion;
    setPaused(reducedMotion);

    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const width = container.clientWidth || 460;
    const height = container.clientHeight || 380;

    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 50);
    camera.position.set(0, 0.85, 7.2);
    camera.lookAt(0, 0, 0);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmremGenerator.dispose();

    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const knurlTex = createKnurlBumpTexture(maxAniso);
    const rubberRoughTex = createMatteRubberRoughnessTexture(maxAniso);
    const shadowTex = createContactShadowTexture();

    // Lighting rig: warm key + cool hemisphere fill + crisp rim light
    const hemi = new THREE.HemisphereLight(0xf6f8e8, 0x2a2f16, 0.95);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff5dc, 2.2);
    keyLight.position.set(5, 6, 5);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.camera.left = -4;
    keyLight.shadow.camera.right = 4;
    keyLight.shadow.camera.top = 4;
    keyLight.shadow.camera.bottom = -4;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xd3e810, 1.45);
    rimLight.position.set(-4.5, 2.5, -3.5);
    scene.add(rimLight);

    // Materials with varied roughness/metalness
    const chromeSteelMat = new THREE.MeshPhysicalMaterial({
      color: 0xd8dce0,
      metalness: 0.96,
      roughness: 0.16,
      clearcoat: 0.6,
      clearcoatRoughness: 0.15,
    });

    const knurledMat = new THREE.MeshStandardMaterial({
      color: 0x3b4043,
      metalness: 0.85,
      roughness: 0.42,
      bumpMap: knurlTex,
      bumpScale: 0.035,
    });

    const matteRubberMat = new THREE.MeshStandardMaterial({
      color: 0x111210,
      metalness: 0.14,
      roughness: 0.72,
      roughnessMap: rubberRoughTex,
    });

    const brushedIronMat = new THREE.MeshStandardMaterial({
      color: 0x1e211c,
      metalness: 0.68,
      roughness: 0.36,
    });

    const limeAccentMat = new THREE.MeshStandardMaterial({
      color: 0xd3e810,
      metalness: 0.25,
      roughness: 0.28,
      emissive: 0x3a4202,
      emissiveIntensity: 0.25,
    });

    // Composite Dumbbell Group
    const dumbbell = new THREE.Group();

    // 1. Contoured LatheGeometry shaft core
    const shaftPoints: THREE.Vector2[] = [
      new THREE.Vector2(0.01, -1.55),
      new THREE.Vector2(0.22, -1.55),
      new THREE.Vector2(0.22, -1.1),
      new THREE.Vector2(0.16, -0.95),
      new THREE.Vector2(0.19, -0.5),
      new THREE.Vector2(0.21, 0),
      new THREE.Vector2(0.19, 0.5),
      new THREE.Vector2(0.16, 0.95),
      new THREE.Vector2(0.22, 1.1),
      new THREE.Vector2(0.22, 1.55),
      new THREE.Vector2(0.01, 1.55),
    ];
    const shaftGeo = new THREE.LatheGeometry(shaftPoints, 32);
    shaftGeo.rotateZ(Math.PI / 2);
    const shaftMesh = new THREE.Mesh(shaftGeo, chromeSteelMat);
    shaftMesh.castShadow = true;
    dumbbell.add(shaftMesh);

    // 2. Knurled center grip sleeve
    const gripGeo = new THREE.CylinderGeometry(0.215, 0.215, 1.25, 32);
    gripGeo.rotateZ(Math.PI / 2);
    const gripMesh = new THREE.Mesh(gripGeo, knurledMat);
    gripMesh.castShadow = true;
    dumbbell.add(gripMesh);

    // 3. Symmetric plate assemblies
    const outerPlateGeo = new THREE.ExtrudeGeometry(createHexPlateShape(1.18), {
      depth: 0.44,
      bevelEnabled: true,
      bevelSegments: 4,
      steps: 1,
      bevelSize: 0.08,
      bevelThickness: 0.08,
    });
    outerPlateGeo.center();
    outerPlateGeo.rotateY(Math.PI / 2);

    const innerPlateGeo = new THREE.ExtrudeGeometry(createHexPlateShape(0.96), {
      depth: 0.24,
      bevelEnabled: true,
      bevelSegments: 3,
      steps: 1,
      bevelSize: 0.06,
      bevelThickness: 0.06,
    });
    innerPlateGeo.center();
    innerPlateGeo.rotateY(Math.PI / 2);

    const collarGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.16, 28);
    collarGeo.rotateZ(Math.PI / 2);

    const trimRingGeo = new THREE.TorusGeometry(0.72, 0.032, 12, 32);
    trimRingGeo.rotateY(Math.PI / 2);

    const capGeo = new THREE.CylinderGeometry(0.42, 0.46, 0.09, 24);
    capGeo.rotateZ(Math.PI / 2);

    for (const dir of [-1, 1]) {
      // Retaining collar
      const collar = new THREE.Mesh(collarGeo, chromeSteelMat);
      collar.position.x = dir * 1.1;
      collar.castShadow = true;
      dumbbell.add(collar);

      // Inner brushed iron plate
      const innerPlate = new THREE.Mesh(innerPlateGeo, brushedIronMat);
      innerPlate.position.x = dir * 1.38;
      innerPlate.castShadow = true;
      dumbbell.add(innerPlate);

      // Outer heavy matte rubber octagonal head
      const outerPlate = new THREE.Mesh(outerPlateGeo, matteRubberMat);
      outerPlate.position.x = dir * 1.88;
      outerPlate.castShadow = true;
      outerPlate.receiveShadow = true;
      dumbbell.add(outerPlate);

      // Lime accent ring
      const accentRing = new THREE.Mesh(trimRingGeo, limeAccentMat);
      accentRing.position.x = dir * 2.18;
      dumbbell.add(accentRing);

      // Chrome end cap
      const cap = new THREE.Mesh(capGeo, chromeSteelMat);
      cap.position.x = dir * 2.19;
      dumbbell.add(cap);
    }

    dumbbell.rotation.set(0.28, -0.52, -0.22);
    scene.add(dumbbell);

    // Soft grounded contact shadow
    const shadowPlaneGeo = new THREE.PlaneGeometry(6.8, 3.2);
    const shadowPlaneMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.72,
    });
    const shadowPlane = new THREE.Mesh(shadowPlaneGeo, shadowPlaneMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -1.65;
    scene.add(shadowPlane);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    let pointerX = 0;
    let pointerY = 0;
    let currentRotY = -0.52;
    let currentRotX = 0.28;
    let elapsed = 0;
    let lastTime = performance.now();
    let frameId = 0;
    let disposed = false;

    const onPointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      pointerX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerY = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    };
    container.addEventListener('pointermove', onPointerMove);

    const onResize = () => {
      if (!container || disposed) return;
      const w = container.clientWidth || 460;
      const h = container.clientHeight || 380;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(container);

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 6);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 6);
    }

    function tick() {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (!pausedRef.current) {
        elapsed += dt;
      }

      const targetY = -0.52 + pointerX * 0.45 + Math.sin(elapsed * 0.65) * 0.28;
      const targetX = 0.28 + pointerY * 0.22 + Math.cos(elapsed * 0.5) * 0.08;
      currentRotY = THREE.MathUtils.damp(currentRotY, targetY, 4.5, dt);
      currentRotX = THREE.MathUtils.damp(currentRotX, targetX, 4.5, dt);

      dumbbell.rotation.y = currentRotY;
      dumbbell.rotation.x = currentRotX;
      dumbbell.position.y = pausedRef.current ? 0 : Math.sin(elapsed * 1.1) * 0.1;

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      container.removeEventListener('pointermove', onPointerMove);
      ro.disconnect();
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
      knurlTex.dispose();
      rubberRoughTex.dispose();
      shadowTex.dispose();
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  const togglePause = () => {
    const next = !paused;
    pausedRef.current = next;
    setPaused(next);
  };

  return (
    <div className="relative w-full h-[320px] sm:h-[380px] lg:h-[440px]">
      <div
        ref={mountRef}
        className="w-full h-full cursor-grab active:cursor-grabbing"
        aria-label="نموذج ثلاثي الأبعاد لدمبل رياضي أسود"
      />
      <button
        type="button"
        onClick={togglePause}
        aria-label={paused ? 'تشغيل الحركة ثلاثية الأبعاد' : 'إيقاف الحركة ثلاثية الأبعاد'}
        className="absolute bottom-3 left-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[var(--ink)]/85 text-white text-xs font-medium hover:bg-[var(--ink)] transition"
      >
        {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
        <span>{paused ? 'تشغيل' : 'إيقاف'}</span>
      </button>
    </div>
  );
}
