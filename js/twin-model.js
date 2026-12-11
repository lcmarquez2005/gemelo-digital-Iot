/**
 * Modelo 3D Articulado de la Excavadora RC IoT (Escala 1:64, Three.js PBR).
 * Cumple estrictamente docs/especificaci_n_del_modelo_3d_three_js.md:
 * - Jerarquía: excavator_root -> chassis -> (track_left, track_right, turret_pivot)
 *              turret_pivot -> (cab, boom_pivot) -> stick_pivot -> bucket_pivot
 * - Pivotes ubicados exactamente en los pasadores mecánicos reales.
 * - Texturas procedurales CanvasTexture ('970 / TOP', triángulo advertencia, 'TRUCK' + flecha roja, orugas).
 * - 3 pistones hidráulicos funcionales orientados y extendidos dinámicamente entre anclajes reales.
 * - Domo LED #b5e61d en techo de cabina activado por código 12 (TOGGLE_LIGHT).
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EXCAVATOR_SPECS, KINEMATIC_LIMITS, NODE_NAMES } from './twin-motion.js';

function createTrackTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#1f2328';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const cleatCount = 16;
  const step = canvas.height / cleatCount;
  for (let i = 0; i < cleatCount; i++) {
    const y = i * step;
    ctx.fillStyle = '#2d333b';
    ctx.fillRect(6, y + 2, canvas.width - 12, step * 0.55);
    ctx.fillStyle = '#111417';
    ctx.fillRect(10, y + step * 0.62, canvas.width - 20, step * 0.22);
    // Remaches laterales sutiles
    ctx.fillStyle = '#4b5563';
    ctx.fillRect(14, y + 4, 8, 4);
    ctx.fillRect(canvas.width - 22, y + 4, 8, 4);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 3.2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSideBodyDecalTexture(mirrored = false) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  // Fondo ocre base
  ctx.fillStyle = EXCAVATOR_SPECS.colors.ochre;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (mirrored) {
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
  }

  // Franja curva gris oscuro enmarcando la rejilla lateral
  ctx.fillStyle = '#2c3036';
  ctx.beginPath();
  ctx.moveTo(235, 36);
  ctx.quadraticCurveTo(335, 22, 468, 46);
  ctx.lineTo(482, 206);
  ctx.quadraticCurveTo(340, 214, 240, 188);
  ctx.closePath();
  ctx.fill();

  // Rejilla lateral simulada dentro de la franja
  ctx.fillStyle = '#181b20';
  for (let i = 0; i < 6; i++) {
    ctx.fillRect(275 + i * 30, 68, 16, 108);
  }

  // Logotipo "970" con "TOP" debajo
  ctx.fillStyle = '#141619';
  ctx.font = '900 72px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('970', 46, 118);

  ctx.fillStyle = '#1f2328';
  ctx.fillRect(46, 134, 128, 36);
  ctx.fillStyle = '#f3f4f6';
  ctx.font = '800 26px system-ui, -apple-system, sans-serif';
  ctx.fillText('TOP', 78, 161);

  // Triángulo amarillo/negro de advertencia
  ctx.save();
  ctx.translate(444, 198);
  ctx.beginPath();
  ctx.moveTo(0, -26);
  ctx.lineTo(24, 18);
  ctx.lineTo(-24, 18);
  ctx.closePath();
  ctx.fillStyle = '#facc15';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#111827';
  ctx.stroke();
  ctx.fillStyle = '#111827';
  ctx.font = 'bold 24px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('!', 0, 11);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBoomDecalTexture(mirrored = false) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = EXCAVATOR_SPECS.colors.ochre;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (mirrored) {
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
  }

  // Flecha roja estilizada
  ctx.fillStyle = '#dc2626';
  ctx.beginPath();
  ctx.moveTo(46, 40);
  ctx.lineTo(118, 64);
  ctx.lineTo(46, 88);
  ctx.lineTo(66, 64);
  ctx.closePath();
  ctx.fill();

  // Logotipo "TRUCK" en negro
  ctx.fillStyle = '#141619';
  ctx.font = '900 62px system-ui, -apple-system, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText('TRUCK', 136, 66);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildTrackAssembly(name, xPos, trackTex) {
  const group = new THREE.Group();
  group.name = name;
  group.position.set(xPos, 0, 0);

  const len = EXCAVATOR_SPECS.track.lengthM; // 0.068
  const wid = EXCAVATOR_SPECS.track.widthM;  // 0.011
  const hgt = EXCAVATOR_SPECS.track.heightM; // 0.018
  const r = hgt / 2; // 0.009
  const span = len - hgt; // 0.050 distancia entre centros de rueda delantera y trasera

  const frameMat = new THREE.MeshStandardMaterial({
    color: EXCAVATOR_SPECS.colors.trackFrame,
    roughness: 0.55,
    metalness: 0.4,
  });
  const bandMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: trackTex,
    roughness: 0.85,
    metalness: 0.12,
  });
  const wheelMat = new THREE.MeshStandardMaterial({
    color: '#2b3036',
    roughness: 0.5,
    metalness: 0.55,
  });

  // Bastidor interno gris medio
  const innerFrame = new THREE.Mesh(
    new THREE.BoxGeometry(wid * 0.72, hgt * 0.58, span),
    frameMat,
  );
  innerFrame.position.set(0, r, 0);
  innerFrame.castShadow = true;
  innerFrame.receiveShadow = true;
  group.add(innerFrame);

  // Banda superior e inferior animable
  const topBand = new THREE.Mesh(
    new THREE.BoxGeometry(wid, 0.003, span),
    bandMat,
  );
  topBand.position.set(0, hgt - 0.0015, 0);
  topBand.castShadow = true;
  group.add(topBand);

  const bottomBand = new THREE.Mesh(
    new THREE.BoxGeometry(wid, 0.003, span),
    bandMat,
  );
  bottomBand.position.set(0, 0.0015, 0);
  bottomBand.castShadow = true;
  group.add(bottomBand);

  // Ruedas motrices/tensoras en los extremos (cilindros envueltos por banda)
  const endWheelGeo = new THREE.CylinderGeometry(r * 0.96, r * 0.96, wid, 20);
  endWheelGeo.rotateZ(Math.PI / 2);

  for (const zEnd of [-span / 2, span / 2]) {
    const endCap = new THREE.Mesh(endWheelGeo, bandMat);
    endCap.position.set(0, r, zEnd);
    endCap.castShadow = true;
    group.add(endCap);

    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 0.52, r * 0.52, wid + 0.0012, 14),
      wheelMat,
    );
    hub.rotation.z = Math.PI / 2;
    hub.position.set(0, r, zEnd);
    group.add(hub);
  }

  // Rodillos inferiores y superiores intermedios
  const rollerGeo = new THREE.CylinderGeometry(0.0024, 0.0024, wid * 0.9, 10);
  rollerGeo.rotateZ(Math.PI / 2);
  for (let i = -2; i <= 2; i++) {
    const roller = new THREE.Mesh(rollerGeo, wheelMat);
    roller.position.set(0, 0.0036, i * 0.0095);
    group.add(roller);
  }

  return group;
}

function buildHydraulicPiston(name) {
  const root = new THREE.Group();
  root.name = name;

  const barrelMat = new THREE.MeshStandardMaterial({
    color: EXCAVATOR_SPECS.colors.trackBand,
    roughness: 0.45,
    metalness: 0.45,
  });
  const rodMat = new THREE.MeshStandardMaterial({
    color: EXCAVATOR_SPECS.colors.pistonRod,
    roughness: 0.2,
    metalness: 0.9,
  });

  // Cilindro orientado a lo largo de +Z desde 0 hasta barrelLen
  const barrelLen = 0.022;
  const barrelGeo = new THREE.CylinderGeometry(0.0022, 0.0022, barrelLen, 12);
  barrelGeo.rotateX(Math.PI / 2);
  barrelGeo.translate(0, 0, barrelLen / 2);
  const barrel = new THREE.Mesh(barrelGeo, barrelMat);
  barrel.castShadow = true;
  root.add(barrel);

  // Tapa / collarín de sello
  const collarGeo = new THREE.CylinderGeometry(0.0025, 0.0025, 0.0025, 12);
  collarGeo.rotateX(Math.PI / 2);
  collarGeo.translate(0, 0, barrelLen);
  root.add(new THREE.Mesh(collarGeo, barrelMat));

  // Vástago extensible (se escala y traslada dinámicamente en updatePistons)
  const rodGroup = new THREE.Group();
  const rodGeo = new THREE.CylinderGeometry(0.0012, 0.0012, 1, 10);
  rodGeo.rotateX(Math.PI / 2);
  rodGeo.translate(0, 0, 0.5);
  const rodMesh = new THREE.Mesh(rodGeo, rodMat);
  rodMesh.castShadow = true;
  rodGroup.add(rodMesh);
  root.add(rodGroup);

  root.userData = { barrelLen, rodGroup };
  return root;
}

function updatePistonBetweenAnchors(pistonGroup, parentGroup, anchorAWorld, anchorBWorld) {
  const localA = parentGroup.worldToLocal(anchorAWorld.clone());
  const localB = parentGroup.worldToLocal(anchorBWorld.clone());
  const delta = localB.clone().sub(localA);
  const dist = Math.max(0.006, delta.length());

  pistonGroup.position.copy(localA);
  pistonGroup.lookAt(anchorBWorld);

  const { barrelLen, rodGroup } = pistonGroup.userData;
  const rodStart = Math.max(0.002, dist - Math.max(barrelLen * 0.92, dist * 0.55));
  rodGroup.position.set(0, 0, rodStart);
  rodGroup.scale.set(1, 1, Math.max(0.004, dist - rodStart));
}

export function buildExcavatorModel() {
  const excavatorRoot = new THREE.Group();
  excavatorRoot.name = NODE_NAMES.ROOT;

  const trackLeftTex = createTrackTexture();
  const trackRightTex = createTrackTexture();
  const sideDecalLeft = createSideBodyDecalTexture(false);
  const sideDecalRight = createSideBodyDecalTexture(true);
  const boomDecalLeft = createBoomDecalTexture(false);
  const boomDecalRight = createBoomDecalTexture(true);

  const ochreMat = new THREE.MeshStandardMaterial({
    color: EXCAVATOR_SPECS.colors.ochre,
    roughness: 0.36,
    metalness: 0.25,
  });
  const graphiteMat = new THREE.MeshStandardMaterial({
    color: EXCAVATOR_SPECS.colors.graphite,
    roughness: 0.72,
    metalness: 0.2,
  });
  const darkIronMat = new THREE.MeshStandardMaterial({
    color: EXCAVATOR_SPECS.colors.chassisBridge,
    roughness: 0.65,
    metalness: 0.45,
  });
  const blackMat = new THREE.MeshStandardMaterial({
    color: EXCAVATOR_SPECS.colors.trackBand,
    roughness: 0.65,
    metalness: 0.2,
  });
  const pinMat = new THREE.MeshStandardMaterial({
    color: EXCAVATOR_SPECS.colors.pinSilver,
    roughness: 0.25,
    metalness: 0.85,
  });

  // 1. CHASSIS
  const chassis = new THREE.Group();
  chassis.name = NODE_NAMES.CHASSIS;
  excavatorRoot.add(chassis);

  const halfSep = EXCAVATOR_SPECS.track.separationM / 2; // 0.017
  const trackLeft = buildTrackAssembly(NODE_NAMES.TRACK_LEFT, halfSep, trackLeftTex);
  const trackRight = buildTrackAssembly(NODE_NAMES.TRACK_RIGHT, -halfSep, trackRightTex);
  chassis.add(trackLeft, trackRight);

  // Puente central conectando orugas
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.007, 0.040), darkIronMat);
  bridge.position.set(0, 0.0095, -0.002);
  bridge.castShadow = true;
  bridge.receiveShadow = true;
  chassis.add(bridge);

  // Corona / anillo de giro cilíndrico visible bajo la torreta
  const swingRing = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.015, 0.005, 24), darkIronMat);
  swingRing.position.set(0, 0.0155, EXCAVATOR_SPECS.turret.pivotZOffsetM);
  swingRing.castShadow = true;
  chassis.add(swingRing);

  // 2. TURRET_PIVOT (desplazado -0.007m hacia atrás)
  const turretPivot = new THREE.Group();
  turretPivot.name = NODE_NAMES.TURRET_PIVOT;
  turretPivot.position.set(0, EXCAVATOR_SPECS.turret.pivotYOffsetM, EXCAVATOR_SPECS.turret.pivotZOffsetM);
  chassis.add(turretPivot);

  // Cubierta base de la plataforma (0.072 x 0.042 x 0.012 m)
  const turretDeck = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.012, 0.072), ochreMat);
  turretDeck.position.set(0, 0.007, -0.003);
  turretDeck.castShadow = true;
  turretDeck.receiveShadow = true;
  turretPivot.add(turretDeck);

  // Cuerpo trasero / compartimento motor con calcomanías '970 / TOP' y triángulo de advertencia
  const engineBlockMats = [
    new THREE.MeshStandardMaterial({ map: sideDecalLeft, roughness: 0.42, metalness: 0.2 }),  // +X (izq)
    new THREE.MeshStandardMaterial({ map: sideDecalRight, roughness: 0.42, metalness: 0.2 }), // -X (der)
    ochreMat,
    ochreMat,
    ochreMat,
    ochreMat,
  ];
  const rearBody = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.016, 0.040), engineBlockMats);
  rearBody.position.set(0, 0.020, -0.019);
  rearBody.castShadow = true;
  rearBody.receiveShadow = true;
  turretPivot.add(rearBody);

  // Contrapeso trasero redondeado
  const counterweight = new THREE.Mesh(new THREE.BoxGeometry(0.041, 0.018, 0.008), ochreMat);
  counterweight.position.set(0, 0.015, -0.038);
  counterweight.castShadow = true;
  turretPivot.add(counterweight);

  // Cubierta superior del motor/contrapeso en gris grafito mate (#2c3036) con ventilación en relieve
  const hoodTop = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.004, 0.032), graphiteMat);
  hoodTop.position.set(0, 0.0295, -0.019);
  hoodTop.castShadow = true;
  turretPivot.add(hoodTop);

  for (let i = 0; i < 4; i++) {
    const vent = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.0014, 0.003), blackMat);
    vent.position.set(0, 0.0318, -0.009 - i * 0.0055);
    turretPivot.add(vent);
  }

  // Tubo de escape negro inclinado atrás
  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.0016, 0.0018, 0.012, 10), blackMat);
  exhaust.position.set(-0.008, 0.035, -0.030);
  exhaust.rotation.x = -0.35;
  exhaust.castShadow = true;
  turretPivot.add(exhaust);

  // Dos pasamanos/barandales negros sobre bordes superiores del cofre
  for (const xRail of [-0.018, 0.018]) {
    const topBar = new THREE.Mesh(new THREE.CylinderGeometry(0.0008, 0.0008, 0.028, 8), blackMat);
    topBar.rotation.x = Math.PI / 2;
    topBar.position.set(xRail, 0.0335, -0.018);
    turretPivot.add(topBar);
    for (const zPost of [-0.030, -0.006]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.0007, 0.0007, 0.006, 8), blackMat);
      post.position.set(xRail, 0.0305, zPost);
      turretPivot.add(post);
    }
  }

  // Pequeño arco protector negro junto a la base derecha del brazo
  const archPostA = new THREE.Mesh(new THREE.CylinderGeometry(0.0009, 0.0009, 0.011, 8), blackMat);
  archPostA.position.set(-0.017, 0.018, 0.024);
  const archPostB = new THREE.Mesh(new THREE.CylinderGeometry(0.0009, 0.0009, 0.011, 8), blackMat);
  archPostB.position.set(-0.017, 0.018, 0.012);
  const archTop = new THREE.Mesh(new THREE.CylinderGeometry(0.0009, 0.0009, 0.013, 8), blackMat);
  archTop.rotation.x = Math.PI / 2;
  archTop.position.set(-0.017, 0.0235, 0.018);
  turretPivot.add(archPostA, archPostB, archTop);

  // Pasarela lateral gris oscuro (#374151) bajo la cabina
  const catwalk = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.0025, 0.030), darkIronMat);
  catwalk.position.set(0.0225, 0.004, 0.013);
  turretPivot.add(catwalk);

  // Soportes de anclaje del brazo principal en plataforma
  const boomMountL = new THREE.Mesh(new THREE.BoxGeometry(0.003, 0.014, 0.014), ochreMat);
  boomMountL.position.set(-0.001, 0.012, 0.025);
  const boomMountR = new THREE.Mesh(new THREE.BoxGeometry(0.003, 0.014, 0.014), ochreMat);
  boomMountR.position.set(-0.011, 0.012, 0.025);
  turretPivot.add(boomMountL, boomMountR);

  // 3. CABINA (hija de turret_pivot, frente-izquierda)
  const cab = new THREE.Group();
  cab.name = NODE_NAMES.CAB;
  cab.position.set(0.010, 0.013, 0.014);
  turretPivot.add(cab);

  const cabWhiteMat = new THREE.MeshStandardMaterial({
    color: EXCAVATOR_SPECS.colors.cabWhite,
    roughness: 0.35,
    metalness: 0.15,
  });
  const frameMat = new THREE.MeshStandardMaterial({
    color: EXCAVATOR_SPECS.colors.windowFrame,
    roughness: 0.55,
    metalness: 0.3,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: '#1e293b',
    roughness: 0.15,
    metalness: 0.55,
    transparent: true,
    opacity: 0.82,
  });

  // Cuerpo de cabina 0.032 (Z) x 0.020 (X) x 0.028 (Y sobre plataforma)
  const cabLower = new THREE.Mesh(new THREE.BoxGeometry(0.020, 0.009, 0.032), cabWhiteMat);
  cabLower.position.set(0, 0.0045, 0);
  cabLower.castShadow = true;
  cab.add(cabLower);

  const cabUpperCore = new THREE.Mesh(new THREE.BoxGeometry(0.0185, 0.016, 0.028), glassMat);
  cabUpperCore.position.set(0, 0.017, 0);
  cab.add(cabUpperCore);

  // Pilares / marcos de ventana oscuros (#181b20)
  for (const [px, pz] of [
    [-0.0092, 0.0145],
    [0.0092, 0.0145],
    [-0.0092, -0.0145],
    [0.0092, -0.0145],
    [0.0092, 0.001],
  ]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.0022, 0.017, 0.0024), frameMat);
    pillar.position.set(px, 0.017, pz);
    pillar.castShadow = true;
    cab.add(pillar);
  }

  // Techo blanco + visera/rejilla superior gris oscuro (#2c3036)
  const cabRoof = new THREE.Mesh(new THREE.BoxGeometry(0.020, 0.003, 0.031), cabWhiteMat);
  cabRoof.position.set(0, 0.0265, 0);
  cabRoof.castShadow = true;
  cab.add(cabRoof);

  const cabVisor = new THREE.Mesh(new THREE.BoxGeometry(0.019, 0.0022, 0.024), graphiteMat);
  cabVisor.position.set(0, 0.0288, -0.001);
  cab.add(cabVisor);

  // Rejilla protectora frontal de barrotes negros delgados sobre el parabrisas
  for (let i = 0; i < 4; i++) {
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.00045, 0.00045, 0.017, 6), blackMat);
    bar.position.set(-0.006 + i * 0.004, 0.017, 0.0164);
    cab.add(bar);
  }
  for (const yBar of [0.012, 0.021]) {
    const crossBar = new THREE.Mesh(new THREE.CylinderGeometry(0.00045, 0.00045, 0.018, 6), blackMat);
    crossBar.rotation.z = Math.PI / 2;
    crossBar.position.set(0, yBar, 0.0164);
    cab.add(crossBar);
  }

  // Domo LED verde amarillento (#b5e61d) en el centro del techo
  const ledMat = new THREE.MeshStandardMaterial({
    color: EXCAVATOR_SPECS.colors.ledGreen,
    emissive: EXCAVATOR_SPECS.colors.ledGreen,
    emissiveIntensity: 0.08,
    roughness: 0.2,
    metalness: 0.1,
  });
  const ledDome = new THREE.Mesh(new THREE.SphereGeometry(0.0026, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.6), ledMat);
  ledDome.position.set(0, 0.030, 0.003);
  cab.add(ledDome);

  const ledLight = new THREE.PointLight(EXCAVATOR_SPECS.colors.ledGreen, 0, 0.09, 2);
  ledLight.position.set(0, 0.034, 0.003);
  cab.add(ledLight);

  // 4. BOOM_PIVOT (pasador real en el frente de la plataforma)
  const boomPivot = new THREE.Group();
  boomPivot.name = NODE_NAMES.BOOM_PIVOT;
  boomPivot.position.set(
    EXCAVATOR_SPECS.boom.pivotLocal.x,
    EXCAVATOR_SPECS.boom.pivotLocal.y,
    EXCAVATOR_SPECS.boom.pivotLocal.z,
  );
  turretPivot.add(boomPivot);

  // Pasador metálico plateado en boom_pivot
  const boomPin = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0022, 0.014, 14), pinMat);
  boomPin.rotation.z = Math.PI / 2;
  boomPivot.add(boomPin);

  // Perfil curvo del brazo principal (0.074 m entre pasadores) usando ExtrudeGeometry ligera
  const boomShape = new THREE.Shape();
  boomShape.moveTo(-0.004, -0.005);
  boomShape.lineTo(0.034, 0.004);
  boomShape.lineTo(0.075, -0.0035);
  boomShape.lineTo(0.075, 0.0035);
  boomShape.lineTo(0.035, 0.0135);
  boomShape.lineTo(-0.004, 0.0055);
  boomShape.closePath();

  const boomGeo = new THREE.ExtrudeGeometry(boomShape, {
    depth: 0.0085,
    bevelEnabled: false,
    curveSegments: 4,
  });
  // Extrude está en XY (X=z brazo, Y=y brazo, Z=x grosor). Rotar -90° en Y para llevar +X -> +Z!
  boomGeo.translate(0, 0, -0.00425);
  boomGeo.rotateY(-Math.PI / 2);
  const boomBody = new THREE.Mesh(boomGeo, ochreMat);
  boomBody.castShadow = true;
  boomBody.receiveShadow = true;
  boomPivot.add(boomBody);

  // Nervadura superior + topes laterales gris oscuro a mitad del brazo
  const boomRib = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.0024, 0.036), ochreMat);
  boomRib.position.set(0, 0.010, 0.035);
  boomRib.rotation.x = 0.22;
  boomPivot.add(boomRib);

  const boomStop = new THREE.Mesh(new THREE.BoxGeometry(0.011, 0.005, 0.007), graphiteMat);
  boomStop.position.set(0, 0.004, 0.042);
  boomPivot.add(boomStop);

  // Calcomanías laterales "TRUCK" con flecha roja en ambos costados del brazo principal
  const decalPanelL = new THREE.Mesh(
    new THREE.PlaneGeometry(0.032, 0.008),
    new THREE.MeshStandardMaterial({ map: boomDecalLeft, roughness: 0.4, metalness: 0.15 }),
  );
  decalPanelL.rotation.order = 'YXZ';
  decalPanelL.rotation.y = Math.PI / 2;
  decalPanelL.rotation.z = 0.23;
  decalPanelL.position.set(0.0044, 0.0044, 0.018);

  const decalPanelR = new THREE.Mesh(
    new THREE.PlaneGeometry(0.032, 0.008),
    new THREE.MeshStandardMaterial({ map: boomDecalRight, roughness: 0.4, metalness: 0.15 }),
  );
  decalPanelR.rotation.order = 'YXZ';
  decalPanelR.rotation.y = -Math.PI / 2;
  decalPanelR.rotation.z = -0.23;
  decalPanelR.position.set(-0.0044, 0.0044, 0.018);
  boomPivot.add(decalPanelL, decalPanelR);

  // Anclajes de pistones en el boom
  const liftPistonBoomAnchor = new THREE.Object3D();
  liftPistonBoomAnchor.position.set(0, -0.001, 0.032);
  boomPivot.add(liftPistonBoomAnchor);

  const stickPistonBoomAnchor = new THREE.Object3D();
  stickPistonBoomAnchor.position.set(0, 0.0125, 0.030);
  boomPivot.add(stickPistonBoomAnchor);

  // 5. STICK_PIVOT (pasador real en extremo del brazo principal, z = 0.074 m)
  const stickPivot = new THREE.Group();
  stickPivot.name = NODE_NAMES.STICK_PIVOT;
  stickPivot.position.set(0, 0, EXCAVATOR_SPECS.boom.pinLengthM);
  boomPivot.add(stickPivot);

  const stickPin = new THREE.Mesh(new THREE.CylinderGeometry(0.002, 0.002, 0.012, 14), pinMat);
  stickPin.rotation.z = Math.PI / 2;
  stickPivot.add(stickPin);

  // Brazo secundario (0.044 m entre pasadores) + orejeta superior trasera para pistón
  const stickShape = new THREE.Shape();
  stickShape.moveTo(-0.0095, 0.0085); // orejeta anclaje pistón
  stickShape.lineTo(-0.003, -0.0035);
  stickShape.lineTo(0.045, -0.003);
  stickShape.lineTo(0.045, 0.003);
  stickShape.lineTo(0.005, 0.006);
  stickShape.lineTo(-0.005, 0.0105);
  stickShape.closePath();

  const stickGeo = new THREE.ExtrudeGeometry(stickShape, {
    depth: 0.007,
    bevelEnabled: false,
    curveSegments: 3,
  });
  stickGeo.translate(0, 0, -0.0035);
  stickGeo.rotateY(-Math.PI / 2);
  const stickBody = new THREE.Mesh(stickGeo, ochreMat);
  stickBody.castShadow = true;
  stickBody.receiveShadow = true;
  stickPivot.add(stickBody);

  const stickPistonLugAnchor = new THREE.Object3D();
  stickPistonLugAnchor.position.set(0, 0.009, -0.008);
  stickPivot.add(stickPistonLugAnchor);

  const bucketPistonStickAnchor = new THREE.Object3D();
  bucketPistonStickAnchor.position.set(0, 0.0065, 0.011);
  stickPivot.add(bucketPistonStickAnchor);

  // 6. BUCKET_PIVOT (pasador real en extremo del brazo secundario, z = 0.044 m)
  const bucketPivot = new THREE.Group();
  bucketPivot.name = NODE_NAMES.BUCKET_PIVOT;
  bucketPivot.position.set(0, 0, EXCAVATOR_SPECS.stick.pinLengthM);
  stickPivot.add(bucketPivot);

  const bucketPin = new THREE.Mesh(new THREE.CylinderGeometry(0.0018, 0.0018, 0.011, 12), pinMat);
  bucketPin.rotation.z = Math.PI / 2;
  bucketPivot.add(bucketPin);

  const steelMat = new THREE.MeshStandardMaterial({
    color: EXCAVATOR_SPECS.colors.bucketSteel,
    roughness: 0.35,
    metalness: 0.7,
  });

  // Cucharón metálico (0.026 x 0.022 x 0.020 m) alineado con el brazo y apertura mirando hacia la cabina
  const bucketShell = new THREE.Group();
  const bWidth = EXCAVATOR_SPECS.bucket.widthM; // 0.022
  const bBack = new THREE.Mesh(new THREE.BoxGeometry(bWidth, 0.013, 0.003), steelMat);
  bBack.position.set(0, 0.004, 0.002);
  const bOuterBack = new THREE.Mesh(new THREE.BoxGeometry(bWidth, 0.003, 0.020), steelMat);
  bOuterBack.position.set(0, 0.0095, 0.011);
  const bInnerLip = new THREE.Mesh(new THREE.BoxGeometry(bWidth, 0.0028, 0.010), steelMat);
  bInnerLip.position.set(0, -0.0025, 0.0055);
  const bSideL = new THREE.Mesh(new THREE.BoxGeometry(0.0022, 0.015, 0.019), steelMat);
  bSideL.position.set(bWidth / 2 - 0.0011, 0.0035, 0.010);
  const bSideR = new THREE.Mesh(new THREE.BoxGeometry(0.0022, 0.015, 0.019), steelMat);
  bSideR.position.set(-bWidth / 2 + 0.0011, 0.0035, 0.010);

  // Cavidad interior oscura abierta hacia la cabina (-Y local)
  const bInterior = new THREE.Mesh(new THREE.BoxGeometry(bWidth - 0.0046, 0.009, 0.014), blackMat);
  bInterior.position.set(0, 0.0040, 0.010);

  // Bieleta gris oscuro hacia el pistón en el lomo exterior (+Y)
  const bLinkage = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.011, 0.004), graphiteMat);
  bLinkage.position.set(0, 0.008, -0.003);

  bucketShell.add(bBack, bOuterBack, bInnerLip, bSideL, bSideR, bInterior, bLinkage);

  // 5 dientes frontales alineados con la espalda exterior del cucharón
  for (let i = 0; i < 5; i++) {
    const xTooth = -0.0085 + i * 0.00425;
    const tooth = new THREE.Mesh(new THREE.ConeGeometry(0.0014, 0.006, 4), steelMat);
    tooth.rotation.x = Math.PI / 2;
    tooth.rotation.y = Math.PI / 4;
    tooth.position.set(xTooth, 0.0092, 0.0235);
    tooth.castShadow = true;
    bucketShell.add(tooth);
  }

  bucketShell.traverse((obj) => {
    if (obj.isMesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });
  bucketPivot.add(bucketShell);

  const bucketPistonTargetAnchor = new THREE.Object3D();
  bucketPistonTargetAnchor.position.set(0, 0.011, -0.004);
  bucketPivot.add(bucketPistonTargetAnchor);

  // Anclaje base del pistón de elevación en plataforma (base frontal derecha)
  const liftPistonTurretAnchor = new THREE.Object3D();
  liftPistonTurretAnchor.position.set(-0.006, 0.007, 0.032);
  turretPivot.add(liftPistonTurretAnchor);

  // 7. SISTEMA DE 3 PISTONES HIDRÁULICOS FUNCIONALES
  const pistonLift = buildHydraulicPiston(NODE_NAMES.PISTON_LIFT);
  const pistonStick = buildHydraulicPiston(NODE_NAMES.PISTON_STICK);
  const pistonBucket = buildHydraulicPiston(NODE_NAMES.PISTON_BUCKET);
  turretPivot.add(pistonLift, pistonStick, pistonBucket);

  // Pose inicial limpia
  turretPivot.rotation.y = KINEMATIC_LIMITS.turretY.initial;
  boomPivot.rotation.x = KINEMATIC_LIMITS.boomX.initial;
  stickPivot.rotation.x = KINEMATIC_LIMITS.stickX.initial;
  bucketPivot.rotation.x = KINEMATIC_LIMITS.bucketX.initial;

  const anchorA = new THREE.Vector3();
  const anchorB = new THREE.Vector3();

  function updatePistons() {
    excavatorRoot.updateMatrixWorld(true);

    liftPistonTurretAnchor.getWorldPosition(anchorA);
    liftPistonBoomAnchor.getWorldPosition(anchorB);
    updatePistonBetweenAnchors(pistonLift, turretPivot, anchorA, anchorB);

    stickPistonBoomAnchor.getWorldPosition(anchorA);
    stickPistonLugAnchor.getWorldPosition(anchorB);
    updatePistonBetweenAnchors(pistonStick, turretPivot, anchorA, anchorB);

    bucketPistonStickAnchor.getWorldPosition(anchorA);
    bucketPistonTargetAnchor.getWorldPosition(anchorB);
    updatePistonBetweenAnchors(pistonBucket, turretPivot, anchorA, anchorB);
  }

  updatePistons();

  return {
    root: excavatorRoot,
    nodes: {
      chassis,
      trackLeft,
      trackRight,
      turretPivot,
      cab,
      boomPivot,
      stickPivot,
      bucketPivot,
      pistonLift,
      pistonStick,
      pistonBucket,
    },
    applyPose(pose) {
      excavatorRoot.position.set(pose.x, 0, pose.z);
      excavatorRoot.rotation.y = pose.heading;
      turretPivot.rotation.y = pose.turretY;
      boomPivot.rotation.x = pose.boomX;
      stickPivot.rotation.x = pose.stickX;
      bucketPivot.rotation.x = pose.bucketX;

      // Desplazamiento visual de eslabones de orugas
      trackLeftTex.offset.y = -(pose.trackLeftOffset / EXCAVATOR_SPECS.track.lengthM) * 3.2;
      trackRightTex.offset.y = -(pose.trackRightOffset / EXCAVATOR_SPECS.track.lengthM) * 3.2;

      // LED de techo (#b5e61d)
      ledMat.emissiveIntensity = pose.lightOn ? 3.2 : 0.08;
      ledLight.intensity = pose.lightOn ? 0.06 : 0;

      updatePistons();
    },
    measureWorldBoundingBox() {
      excavatorRoot.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(excavatorRoot);
      const size = new THREE.Vector3();
      box.getSize(size);
      return {
        min: { x: box.min.x, y: box.min.y, z: box.min.z },
        max: { x: box.max.x, y: box.max.y, z: box.max.z },
        size: { x: size.x, y: size.y, z: size.z },
      };
    },
  };
}

/**
 * Crea el visor Three.js completo (escena, cámara, renderer, luces, suelo métrico y OrbitControls).
 */
export function createTwinViewport(containerEl) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0b1120');
  scene.fog = new THREE.Fog('#0b1120', 0.55, 1.8);

  const width = Math.max(300, containerEl.clientWidth || 640);
  const height = Math.max(240, containerEl.clientHeight || 420);

  const camera = new THREE.PerspectiveCamera(38, width / height, 0.005, 6);
  camera.position.set(0.18, 0.14, 0.22);

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;

  containerEl.innerHTML = '';
  containerEl.appendChild(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 0.09;
  controls.maxDistance = 0.95;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.target.set(0, 0.032, 0.02);
  controls.update();

  // Iluminación PBR equilibrada
  const hemiLight = new THREE.HemisphereLight('#e2e8f0', '#1e293b', 1.15);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight('#fff7ed', 2.2);
  keyLight.position.set(0.28, 0.45, 0.24);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.camera.near = 0.05;
  keyLight.shadow.camera.far = 1.2;
  const d = 0.28;
  keyLight.shadow.camera.left = -d;
  keyLight.shadow.camera.right = d;
  keyLight.shadow.camera.top = d;
  keyLight.shadow.camera.bottom = -d;
  keyLight.shadow.bias = -0.001;
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight('#93c5fd', 0.65);
  fillLight.position.set(-0.25, 0.2, -0.2);
  scene.add(fillLight);

  // Suelo y grilla métrica ampliada (sin limitación de recorrido)
  const floorGeo = new THREE.PlaneGeometry(10, 10);
  const floorMat = new THREE.MeshStandardMaterial({
    color: '#111827',
    roughness: 0.92,
    metalness: 0.05,
  });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const grid = new THREE.GridHelper(10, 250, '#334155', '#1e293b');
  grid.position.y = 0.0002;
  scene.add(grid);

  const model = buildExcavatorModel();
  scene.add(model.root);

  function setCameraPreset(preset, followTarget = true) {
    const cx = followTarget ? model.root.position.x : 0;
    const cz = followTarget ? model.root.position.z : 0;
    const target = new THREE.Vector3(cx, 0.032, cz + 0.015);
    const dist = 0.24;

    switch (preset) {
      case 'front':
        camera.position.set(cx, 0.055, cz + dist);
        break;
      case 'back':
        camera.position.set(cx, 0.065, cz - dist);
        break;
      case 'left':
        camera.position.set(cx + dist, 0.055, cz + 0.015);
        break;
      case 'right':
        camera.position.set(cx - dist, 0.055, cz + 0.015);
        break;
      case 'top':
        camera.position.set(cx, 0.28, cz + 0.02);
        break;
      case 'iso':
      default:
        camera.position.set(cx + 0.17, 0.13, cz + 0.20);
        break;
    }
    controls.target.copy(target);
    controls.update();
  }

  function resize() {
    const w = Math.max(260, containerEl.clientWidth || 640);
    const h = Math.max(220, containerEl.clientHeight || 420);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }

  function render() {
    controls.update();
    renderer.render(scene, camera);
  }

  return {
    scene,
    camera,
    renderer,
    controls,
    model,
    setCameraPreset,
    resize,
    render,
    async exportGLBBlob() {
      const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
      const exporter = new GLTFExporter();
      return new Promise((resolve, reject) => {
        exporter.parse(
          model.root,
          (result) => {
            if (result instanceof ArrayBuffer) {
              resolve(new Blob([result], { type: 'model/gltf-binary' }));
            } else {
              resolve(new Blob([JSON.stringify(result)], { type: 'model/gltf+json' }));
            }
          },
          (err) => reject(err),
          { binary: true },
        );
      });
    },
  };
}
