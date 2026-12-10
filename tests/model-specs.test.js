import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_COMMAND_CATALOG,
  MOVEMENT_SPEC_TABLE,
  validateNetworkSettings,
} from '../js/config.js';
import {
  EXCAVATOR_SPECS,
  KINEMATIC_LIMITS,
  NODE_NAMES,
  computeArmPlanarKinematics,
} from '../js/twin-motion.js';

test('Catálogo real tiene los 12 códigos completos y código 9 es DETENER', () => {
  assert.equal(DEFAULT_COMMAND_CATALOG.length, 12);
  const stopCmd = DEFAULT_COMMAND_CATALOG.find((c) => c.codigo === 9);
  assert.equal(stopCmd?.nombre, 'DETENER');
  const lightCmd = DEFAULT_COMMAND_CATALOG.find((c) => c.codigo === 12);
  assert.equal(lightCmd?.nombre, 'TOGGLE_LIGHT');
  for (let code = 1; code <= 12; code++) {
    assert.ok(MOVEMENT_SPEC_TABLE[code], `Falta mapeo para código ${code}`);
  }
});

test('Jerarquía y nombres de nodos son estables', () => {
  assert.equal(NODE_NAMES.ROOT, 'excavator_root');
  assert.equal(NODE_NAMES.CHASSIS, 'chassis');
  assert.equal(NODE_NAMES.TRACK_LEFT, 'track_left');
  assert.equal(NODE_NAMES.TRACK_RIGHT, 'track_right');
  assert.equal(NODE_NAMES.TURRET_PIVOT, 'turret_pivot');
  assert.equal(NODE_NAMES.CAB, 'cab');
  assert.equal(NODE_NAMES.BOOM_PIVOT, 'boom_pivot');
  assert.equal(NODE_NAMES.STICK_PIVOT, 'stick_pivot');
  assert.equal(NODE_NAMES.BUCKET_PIVOT, 'bucket_pivot');
});

test('Dimensiones del modelo 1:64 y pose de trabajo cumplen error relativo <= 5%', () => {
  const totalTrackWidth = EXCAVATOR_SPECS.track.separationM + EXCAVATOR_SPECS.track.widthM;
  assert.ok(Math.abs(totalTrackWidth - EXCAVATOR_SPECS.envelope.widthM) < 1e-6);

  const fk = computeArmPlanarKinematics({
    boomX: KINEMATIC_LIMITS.boomX.initial,
    stickX: KINEMATIC_LIMITS.stickX.initial,
    bucketX: KINEMATIC_LIMITS.bucketX.initial,
  });

  // Contrapeso llega hasta z = -0.046 m en mundo respecto al centro de orugas
  const rearZ = EXCAVATOR_SPECS.turret.pivotZOffsetM - 0.039;
  const virtualLength = fk.bucketTip.z - rearZ;
  const virtualHeight = fk.maxArmY;

  const lengthRelErr = Math.abs(virtualLength - EXCAVATOR_SPECS.envelope.lengthM) / EXCAVATOR_SPECS.envelope.lengthM;
  const heightRelErr = Math.abs(virtualHeight - EXCAVATOR_SPECS.envelope.heightM) / EXCAVATOR_SPECS.envelope.heightM;

  assert.ok(lengthRelErr <= 0.05, `Error relativo de largo ${lengthRelErr} supera 5% (virtual=${virtualLength.toFixed(4)})`);
  assert.ok(heightRelErr <= 0.05, `Error relativo de altura ${heightRelErr} supera 5% (virtual=${virtualHeight.toFixed(4)})`);
  assert.ok(fk.minBucketY > 0.01, 'En pose de trabajo el cucharón debe quedar sobre el suelo');
});

test('Seguridad de red rechaza mixed content HTTP/WS bajo página HTTPS', () => {
  assert.throws(
    () =>
      validateNetworkSettings(
        { apiBaseUrl: 'http://54.82.137.170', wsBaseUrl: 'wss://54.82.137.170' },
        'https:',
      ),
    /Mixed Content/i,
  );
  assert.throws(
    () =>
      validateNetworkSettings(
        { apiBaseUrl: 'https://54.82.137.170', wsBaseUrl: 'ws://54.82.137.170' },
        'https:',
      ),
    /Mixed Content/i,
  );
});
