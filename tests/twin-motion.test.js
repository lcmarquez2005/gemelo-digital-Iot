import test from 'node:test';
import assert from 'node:assert/strict';
import { KINEMATIC_LIMITS, TwinMotionController } from '../js/twin-motion.js';

test('Cinemática diferencial de orugas: avanzar, retroceder y girar según v=(vR+vL)/2 y omega=(vR-vL)/L', () => {
  const ctrl = new TwinMotionController();

  ctrl.applyCommand({ codigo: 1, durationMs: 1000, nowMs: 0 });
  ctrl.step(0.05, 50);
  assert.ok(ctrl.pose.z > 0, 'AVANZAR debe incrementar +Z');
  assert.equal(ctrl.pose.heading, 0);
  assert.equal(ctrl.pose.trackLeftOffset, ctrl.pose.trackRightOffset);

  const zAfterForward = ctrl.pose.z;
  ctrl.applyCommand({ codigo: 2, durationMs: 1000, nowMs: 100 });
  ctrl.step(0.05, 150);
  assert.ok(ctrl.pose.z < zAfterForward, 'RETROCEDER debe disminuir Z');

  ctrl.applyCommand({ codigo: 3, durationMs: 1000, nowMs: 200 });
  ctrl.step(0.05, 250);
  assert.ok(ctrl.pose.heading > 0, 'GIRAR_IZQUIERDA debe rotar heading positivo');
  assert.ok(ctrl.pose.trackLeftOffset < ctrl.pose.trackRightOffset);

  const hAfterLeft = ctrl.pose.heading;
  ctrl.applyCommand({ codigo: 4, durationMs: 1000, nowMs: 300 });
  ctrl.step(0.05, 350);
  assert.ok(ctrl.pose.heading < hAfterLeft, 'GIRAR_DERECHA debe rotar heading negativo');
});

test('Delta-time se acota tras pausas y movimiento vence al expirar duración sin esperar STOP', () => {
  const ctrl = new TwinMotionController();
  ctrl.applyCommand({ codigo: 1, durationMs: 500, nowMs: 0 });

  // Simular salto de 5 segundos en delta: debe acotarse a maxDeltaS (0.05s)
  ctrl.step(5.0, 100);
  assert.ok(ctrl.pose.z < 0.01, `Delta no se acotó correctamente: z=${ctrl.pose.z}`);

  // Avanzar más allá del plazo (500ms) -> debe auto-detenerse
  const snap = ctrl.step(0.04, 600);
  assert.equal(snap.motion.active, false);
  assert.equal(snap.motion.codigo, 9);

  // Al bajar al tope con BAJAR_BRAZO (6) pasa por curl_bottom (recoge stick y bucket por completo) y luego sube abriendo
  const digCtrl = new TwinMotionController();
  digCtrl.applyCommand({ codigo: 6, continuous: true, nowMs: 0 });
  let sawCurlBottom = false;
  let reachedFullCurl = false;
  let startedOpeningOnAscent = false;

  for (let t = 50; t <= 6000; t += 50) {
    digCtrl.step(0.05, t);
    if (digCtrl.motion.armCyclePhase === 'curl_bottom') {
      sawCurlBottom = true;
    }
    if (
      digCtrl.pose.stickX >= KINEMATIC_LIMITS.stickX.max - 0.02 &&
      digCtrl.pose.bucketX >= KINEMATIC_LIMITS.bucketX.max - 0.02
    ) {
      reachedFullCurl = true;
    }
    if (
      reachedFullCurl &&
      digCtrl.motion.armCyclePhase === 'up' &&
      digCtrl.pose.bucketX < KINEMATIC_LIMITS.bucketX.max - 0.1
    ) {
      startedOpeningOnAscent = true;
      break;
    }
  }
  assert.equal(sawCurlBottom, true, 'Debe entrar a fase curl_bottom al bajar al tope');
  assert.equal(reachedFullCurl, true, 'Debe recoger completamente stick y bucket en el tope inferior');
  assert.equal(startedOpeningOnAscent, true, 'Al subir desde ahí debe abrir la pala en el recorrido');

  // Modo continuo (botón/joystick mantenido) no se pausa solo tras > 5s y se detiene con DETENER
  ctrl.applyCommand({ codigo: 1, continuous: true, nowMs: 1000 });
  for (let t = 1050; t <= 6000; t += 50) {
    ctrl.step(0.05, t);
  }
  assert.equal(ctrl.motion.active, true);
  ctrl.applyCommand({ codigo: 9, nowMs: 6050 });
  assert.equal(ctrl.motion.active, false);
});

test('Límites angulares y tope contra el suelo (y >= 0) impiden interpenetración', () => {
  const ctrl = new TwinMotionController();

  // Intentar bajar brazo más allá del límite o suelo
  ctrl.applyCommand({ codigo: 6, durationMs: 4000, nowMs: 0 });
  for (let t = 50; t <= 3500; t += 50) {
    ctrl.step(0.05, t);
  }
  const snap = ctrl.getPoseSnapshot();
  assert.ok(snap.boomX <= KINEMATIC_LIMITS.boomX.max);
  assert.ok(snap.kinematics.minBucketY >= KINEMATIC_LIMITS.floorMinYM - 0.002);

  // Prueba individual de cada articulación (torreta limitada a ±150°)
  const maxTurret = (150 * Math.PI) / 180;
  assert.equal(ctrl.setJointAngle('turretY', Math.PI), true);
  assert.ok(Math.abs(ctrl.pose.turretY - maxTurret) < 1e-9);
  assert.equal(ctrl.setJointAngle('turretY', -Math.PI), true);
  assert.ok(Math.abs(ctrl.pose.turretY + maxTurret) < 1e-9);

  // Giro continuo por comando tampoco cruza ±150°
  ctrl.setJointAngle('turretY', 0);
  ctrl.applyCommand({ codigo: 8, durationMs: 4000, nowMs: 0 });
  for (let t = 50; t <= 4000; t += 50) {
    ctrl.step(0.05, t);
  }
  assert.ok(Math.abs(ctrl.pose.turretY - maxTurret) < 1e-9);

  // Recorrido de orugas sin limitación de distancia (> 1.0 m)
  const driveCtrl = new TwinMotionController();
  for (let round = 0; round < 5; round++) {
    driveCtrl.applyCommand({ codigo: 1, durationMs: 4000, nowMs: round * 4000 });
    for (let t = 50; t <= 4000; t += 50) {
      driveCtrl.step(0.05, round * 4000 + t);
    }
  }
  assert.ok(driveCtrl.pose.z > 1.2, `Orugas deben avanzar sin límite (z=${driveCtrl.pose.z})`);

  assert.equal(ctrl.setJointAngle('boomX', -99), true);
  assert.equal(ctrl.pose.boomX, KINEMATIC_LIMITS.boomX.min);
  assert.equal(ctrl.setJointAngle('stickX', 99), true);
  assert.equal(ctrl.pose.stickX, KINEMATIC_LIMITS.stickX.max);
  assert.equal(ctrl.setJointAngle('bucketX', -99), true);
  assert.equal(ctrl.pose.bucketX, KINEMATIC_LIMITS.bucketX.min);
});

test('Auxiliares (10, 11, 12), DETENER (9) y resetVisualPose funcionan correctamente', () => {
  const ctrl = new TwinMotionController();
  ctrl.applyCommand({ codigo: 12, nowMs: 0 });
  assert.equal(ctrl.pose.lightOn, true);
  ctrl.applyCommand({ codigo: 11, nowMs: 10 });
  assert.equal(ctrl.pose.musicOn, true);
  ctrl.applyCommand({ codigo: 10, nowMs: 20 });
  assert.equal(ctrl.pose.powerOn, false);

  ctrl.applyCommand({ codigo: 5, durationMs: 1000, nowMs: 30 });
  ctrl.step(0.05, 80);
  ctrl.applyCommand({ codigo: 9, nowMs: 90 });
  assert.equal(ctrl.motion.active, false);

  ctrl.resetVisualPose();
  assert.equal(ctrl.pose.x, 0);
  assert.equal(ctrl.pose.boomX, KINEMATIC_LIMITS.boomX.initial);
});

test('Brazo en modo continuo (SUBIR_BRAZO / BAJAR_BRAZO) realiza ciclo fluido infinito sin atascarse ni penetrar el suelo', () => {
  for (const codigo of [5, 6]) {
    const ctrl = new TwinMotionController();
    ctrl.applyCommand({ codigo, continuous: true, nowMs: 0 });

    let minTipY = Infinity;
    let maxTipY = -Infinity;
    const phases = new Set();

    for (let t = 50; t <= 6500; t += 50) {
      const snap = ctrl.step(0.05, t);
      phases.add(snap.motion.armCyclePhase);
      minTipY = Math.min(minTipY, snap.kinematics.minBucketY);
      maxTipY = Math.max(maxTipY, snap.kinematics.bucketTip.y);
      assert.ok(
        snap.kinematics.minBucketY >= KINEMATIC_LIMITS.floorMinYM - 0.002,
        `Código ${codigo} penetró el suelo en t=${t}ms: minBucketY=${snap.kinematics.minBucketY}`,
      );
    }

    assert.ok(phases.has('up') && phases.has('down'), `Código ${codigo} debe alternar fases up/down`);
    assert.ok(maxTipY - minTipY > 0.08, `Código ${codigo} debe recorrer un ciclo amplio (delta=${maxTipY - minTipY})`);
  }
});
