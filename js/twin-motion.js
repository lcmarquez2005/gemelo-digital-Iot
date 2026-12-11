/**
 * Motor cinemático puro del Gemelo Digital 3D (sin dependencias de Three.js ni DOM).
 * Define especificaciones dimensionales exactas (escala 1:64 en metros), jerarquía,
 * límites angulares seguros, cinemática diferencial de orugas, integración acotada por delta
 * y tope anti-penetración con el suelo (y = 0).
 */

import { MOVEMENT_SPEC_TABLE, TWIN_DEFAULT_CONFIG } from './config.js';

export const NODE_NAMES = Object.freeze({
  ROOT: 'excavator_root',
  CHASSIS: 'chassis',
  TRACK_LEFT: 'track_left',
  TRACK_RIGHT: 'track_right',
  TURRET_PIVOT: 'turret_pivot',
  CAB: 'cab',
  BOOM_PIVOT: 'boom_pivot',
  STICK_PIVOT: 'stick_pivot',
  BUCKET_PIVOT: 'bucket_pivot',
  PISTON_LIFT: 'piston_lift',
  PISTON_STICK: 'piston_stick',
  PISTON_BUCKET: 'piston_bucket',
});

/**
 * Medidas reales objetivo de la excavadora RC escala 1:64 (en metros).
 * Suelo en y = 0, frente definido en +Z.
 */
export const EXCAVATOR_SPECS = Object.freeze({
  scaleLabel: '1:64',
  envelope: {
    lengthM: 0.170,
    widthM: 0.045,
    heightM: 0.080,
  },
  track: {
    lengthM: 0.068,
    widthM: 0.011,
    heightM: 0.018,
    separationM: 0.034,
  },
  turret: {
    lengthM: 0.072,
    widthM: 0.042,
    heightM: 0.028,
    pivotZOffsetM: -0.007,
    pivotYOffsetM: 0.018,
  },
  cab: {
    lengthM: 0.032,
    widthM: 0.020,
    heightM: 0.028,
    frontTrackProtrusionM: 0.011,
  },
  boom: {
    pinLengthM: 0.074,
    pivotLocal: { x: -0.006, y: 0.013, z: 0.026 },
  },
  stick: {
    pinLengthM: 0.044,
    pivotLocal: { x: 0, y: 0, z: 0.074 },
  },
  bucket: {
    lengthM: 0.026,
    widthM: 0.022,
    heightM: 0.020,
    teethCount: 5,
    pivotLocal: { x: 0, y: 0, z: 0.044 },
  },
  colors: {
    ochre: '#c87d28',
    cabWhite: '#e8eaed',
    graphite: '#2c3036',
    trackFrame: '#4b5563',
    trackBand: '#1f2328',
    chassisBridge: '#374151',
    windowFrame: '#181b20',
    pinSilver: '#d1d5db',
    bucketSteel: '#6b7280',
    pistonRod: '#9ca3af',
    ledGreen: '#b5e61d',
  },
});

export const KINEMATIC_LIMITS = Object.freeze({
  // Torreta limitada a ±150° (30° muertos por lado en la parte trasera)
  turretY: { min: -(150 * Math.PI) / 180, max: (150 * Math.PI) / 180, initial: 0, wrap: false },
  boomX: { min: -1.05, max: 0.22, initial: -0.68 },
  stickX: { min: 0.45, max: 2.05, initial: 1.28 },
  bucketX: { min: -0.35, max: 1.55, initial: 0.55 },
  floorMinYM: 0.002,
});

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function normalizeAngleRad(rad) {
  if (!Number.isFinite(rad)) return 0;
  let a = (rad + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  return a - Math.PI;
}

/**
 * Cinemática directa simplificada en el plano del brazo para verificar altura mínima
 * sobre el suelo (y >= 0) y dimensiones de envolvente en pose de trabajo.
 */
export function computeArmPlanarKinematics({
  boomX = KINEMATIC_LIMITS.boomX.initial,
  stickX = KINEMATIC_LIMITS.stickX.initial,
  bucketX = KINEMATIC_LIMITS.bucketX.initial,
} = {}) {
  const boomBaseY = EXCAVATOR_SPECS.turret.pivotYOffsetM + EXCAVATOR_SPECS.boom.pivotLocal.y;
  const boomBaseZ = EXCAVATOR_SPECS.turret.pivotZOffsetM + EXCAVATOR_SPECS.boom.pivotLocal.z;

  const boomPitch = boomX;
  const stickPinZ = boomBaseZ + EXCAVATOR_SPECS.boom.pinLengthM * Math.cos(boomPitch);
  const stickPinY = boomBaseY - EXCAVATOR_SPECS.boom.pinLengthM * Math.sin(boomPitch);

  const stickPitch = boomPitch + stickX;
  const bucketPinZ = stickPinZ + EXCAVATOR_SPECS.stick.pinLengthM * Math.cos(stickPitch);
  const bucketPinY = stickPinY - EXCAVATOR_SPECS.stick.pinLengthM * Math.sin(stickPitch);

  const bucketPitch = stickPitch + bucketX;
  const bucketRadius = 0.022;
  const bucketTipZ = bucketPinZ + bucketRadius * Math.cos(bucketPitch - 0.55);
  const bucketTipY = bucketPinY - bucketRadius * Math.sin(bucketPitch - 0.15);

  const minBucketY = Math.min(bucketPinY, bucketTipY, bucketPinY - 0.016);
  const maxArmY = Math.max(boomBaseY, stickPinY + 0.003, bucketPinY);

  return {
    boomBase: { y: boomBaseY, z: boomBaseZ },
    stickPin: { y: stickPinY, z: stickPinZ },
    bucketPin: { y: bucketPinY, z: bucketPinZ },
    bucketTip: { y: bucketTipY, z: bucketTipZ },
    minBucketY,
    maxArmY,
  };
}

export class TwinMotionController {
  constructor(config = TWIN_DEFAULT_CONFIG) {
    this.config = { ...TWIN_DEFAULT_CONFIG, ...config };
    this.pose = this.createInitialPose();
    this.motion = this._createIdleMotion();
  }

  createInitialPose() {
    return {
      x: 0,
      z: 0,
      heading: 0,
      trackLeftOffset: 0,
      trackRightOffset: 0,
      turretY: KINEMATIC_LIMITS.turretY.initial,
      boomX: KINEMATIC_LIMITS.boomX.initial,
      stickX: KINEMATIC_LIMITS.stickX.initial,
      bucketX: KINEMATIC_LIMITS.bucketX.initial,
      powerOn: true,
      musicOn: false,
      lightOn: false,
    };
  }

  _createIdleMotion() {
    return {
      codigo: 9,
      nombre: 'DETENER',
      source: 'INIT',
      active: false,
      activeUntilMs: 0,
      vL: 0,
      vR: 0,
      turretVel: 0,
      boomVel: 0,
      stickVel: 0,
      bucketVel: 0,
      armCyclePhase: null,
    };
  }

  getPoseSnapshot() {
    return {
      ...this.pose,
      motion: { ...this.motion },
      kinematics: computeArmPlanarKinematics(this.pose),
    };
  }

  /**
   * Restablece únicamente la pose visual del gemelo digital (nunca envía órdenes físicas).
   */
  resetVisualPose() {
    const prevAux = {
      powerOn: this.pose.powerOn,
      musicOn: this.pose.musicOn,
      lightOn: this.pose.lightOn,
    };
    this.pose = { ...this.createInitialPose(), ...prevAux };
    this.motion = this._createIdleMotion();
    return this.getPoseSnapshot();
  }

  /**
   * Ajuste directo seguro de una articulación (útil para banco de pruebas de articulaciones en DEMO).
   */
  setJointAngle(jointName, valueRad) {
    if (!Number.isFinite(valueRad)) return false;
    if (jointName === 'turretY') {
      this.pose.turretY = clamp(valueRad, KINEMATIC_LIMITS.turretY.min, KINEMATIC_LIMITS.turretY.max);
      return true;
    }
    if (jointName === 'boomX') {
      const candidate = clamp(valueRad, KINEMATIC_LIMITS.boomX.min, KINEMATIC_LIMITS.boomX.max);
      const fk = computeArmPlanarKinematics({ ...this.pose, boomX: candidate });
      if (fk.minBucketY < KINEMATIC_LIMITS.floorMinYM && candidate > this.pose.boomX) {
        return false;
      }
      this.pose.boomX = candidate;
      return true;
    }
    if (jointName === 'stickX') {
      const candidate = clamp(valueRad, KINEMATIC_LIMITS.stickX.min, KINEMATIC_LIMITS.stickX.max);
      const fk = computeArmPlanarKinematics({ ...this.pose, stickX: candidate });
      if (fk.minBucketY < KINEMATIC_LIMITS.floorMinYM && candidate > this.pose.stickX) {
        return false;
      }
      this.pose.stickX = candidate;
      return true;
    }
    if (jointName === 'bucketX') {
      this.pose.bucketX = clamp(valueRad, KINEMATIC_LIMITS.bucketX.min, KINEMATIC_LIMITS.bucketX.max);
      return true;
    }
    return false;
  }

  /**
   * Aplica un código real del catálogo con duración autorizada acotada.
   * El movimiento se detiene automáticamente al vencer el plazo, alcanzar límites o recibir DETENER (9).
   */
  applyCommand({ codigo, nombre = '', durationMs = null, continuous = false, source = 'SIM', nowMs = 0 }) {
    const code = Number(codigo);
    const spec = MOVEMENT_SPEC_TABLE[code];
    if (!spec) {
      return { ok: false, reason: `Código ${codigo} fuera de catálogo` };
    }

    if (code === 9) {
      this.motion = { ...this._createIdleMotion(), source };
      return { ok: true, stopped: true, codigo: 9, nombre: 'DETENER' };
    }

    if (code === 10) {
      this.pose.powerOn = !this.pose.powerOn;
      if (!this.pose.powerOn) {
        this.motion = { ...this._createIdleMotion(), source };
      }
      return { ok: true, toggled: 'powerOn', value: this.pose.powerOn, codigo: 10, nombre: 'ENCENDER' };
    }

    if (code === 11) {
      this.pose.musicOn = !this.pose.musicOn;
      return { ok: true, toggled: 'musicOn', value: this.pose.musicOn, codigo: 11, nombre: 'TOGGLE_MUSIC' };
    }

    if (code === 12) {
      this.pose.lightOn = !this.pose.lightOn;
      return { ok: true, toggled: 'lightOn', value: this.pose.lightOn, codigo: 12, nombre: 'TOGGLE_LIGHT' };
    }

    const hasExplicitDuration = Number.isFinite(durationMs) && durationMs > 0;
    const isContinuousHold = Boolean(continuous) && !hasExplicitDuration;
    const rawDur = hasExplicitDuration
      ? durationMs
      : spec.defaultDurationMs || this.config.commandDefaultDurationMs;
    const boundedDurationMs = isContinuousHold ? Infinity : clamp(rawDur, 100, this.config.commandMaxDurationMs);

    const next = {
      ...this._createIdleMotion(),
      codigo: code,
      nombre: nombre || spec.nombre,
      source,
      active: true,
      activeUntilMs: isContinuousHold ? Infinity : nowMs + boundedDurationMs,
    };

    switch (code) {
      case 1: // AVANZAR
        next.vL = this.config.linearSpeedMps;
        next.vR = this.config.linearSpeedMps;
        break;
      case 2: // RETROCEDER
        next.vL = -this.config.linearSpeedMps;
        next.vR = -this.config.linearSpeedMps;
        break;
      case 3: // GIRAR_IZQUIERDA -> giro antihorario (+Y)
        next.vL = -this.config.turnTrackSpeedMps;
        next.vR = this.config.turnTrackSpeedMps;
        break;
      case 4: // GIRAR_DERECHA -> giro horario (-Y)
        next.vL = this.config.turnTrackSpeedMps;
        next.vR = -this.config.turnTrackSpeedMps;
        break;
      case 5: // SUBIR_BRAZO (ciclo continuo fluido: sube, da la vuelta arriba y baja)
        next.armCyclePhase = 'up';
        next.boomVel = -this.config.boomSpeedRadPs;
        next.stickVel = -this.config.stickSpeedRadPs;
        next.bucketVel = -this.config.bucketSpeedRadPs;
        break;
      case 6: // BAJAR_BRAZO (ciclo continuo fluido: baja al suelo, recoge y sube)
        next.armCyclePhase = 'down';
        next.boomVel = this.config.boomSpeedRadPs;
        next.stickVel = this.config.stickSpeedRadPs;
        next.bucketVel = this.config.bucketSpeedRadPs;
        break;
      case 7: // ABRIR_PALA / ROTAR_DERECHA
        next.turretVel = -this.config.turretSpeedRadPs;
        next.bucketVel = -this.config.bucketSpeedRadPs * 0.5;
        break;
      case 8: // CERRAR_PALA / ROTAR_IZQUIERDA
        next.turretVel = this.config.turretSpeedRadPs;
        next.bucketVel = this.config.bucketSpeedRadPs * 0.5;
        break;
      default:
        break;
    }

    this.motion = next;
    return {
      ok: true,
      codigo: code,
      nombre: next.nombre,
      boundedDurationMs,
    };
  }

  /**
   * Integra el movimiento continuo por delta de tiempo en segundos (acotado).
   */
  step(rawDtSeconds, nowMs = 0) {
    if (!Number.isFinite(rawDtSeconds) || rawDtSeconds <= 0) {
      return this.getPoseSnapshot();
    }

    const dt = clamp(rawDtSeconds, 0, this.config.maxDeltaS);

    if (this.motion.active && nowMs >= this.motion.activeUntilMs) {
      this.motion = { ...this._createIdleMotion(), source: 'TIMEOUT_LOCAL' };
      return this.getPoseSnapshot();
    }

    if (!this.motion.active) {
      return this.getPoseSnapshot();
    }

    const { vL, vR, turretVel, boomVel, stickVel, bucketVel } = this.motion;

    // 1. Cinemática diferencial de orugas (sin limitación de recorrido)
    if (vL !== 0 || vR !== 0) {
      const L = this.config.trackSeparationM;
      const v = (vR + vL) / 2;
      const omega = (vR - vL) / L;

      this.pose.heading = normalizeAngleRad(this.pose.heading + omega * dt);
      this.pose.x += v * Math.sin(this.pose.heading) * dt;
      this.pose.z += v * Math.cos(this.pose.heading) * dt;

      this.pose.trackLeftOffset += vL * dt;
      this.pose.trackRightOffset += vR * dt;
    }

    // 2. Torreta (eje vertical Y limitada a ±150°)
    if (turretVel !== 0) {
      this.pose.turretY = clamp(
        this.pose.turretY + turretVel * dt,
        KINEMATIC_LIMITS.turretY.min,
        KINEMATIC_LIMITS.turretY.max,
      );
    }

    // 3. Brazo principal, secundario y cucharón con ciclo fluido continuo y prevención de colisión contra el suelo
    if (this.motion.armCyclePhase || boomVel !== 0 || stickVel !== 0 || bucketVel !== 0) {
      if (this.motion.armCyclePhase) {
        let targetBoomVel = 0;
        let targetStickVel = 0;
        let targetBucketVel = 0;

        if (this.motion.armCyclePhase === 'up') {
          targetBoomVel = -this.config.boomSpeedRadPs;
          targetStickVel = -this.config.stickSpeedRadPs;
          targetBucketVel = -this.config.bucketSpeedRadPs * 1.15;
        } else if (this.motion.armCyclePhase === 'down') {
          // Va cerrando antebrazo y pala desde que viene bajando desde arriba para acortar el recorrido
          targetBoomVel = this.config.boomSpeedRadPs;
          targetStickVel = this.config.stickSpeedRadPs * 1.0;
          targetBucketVel = this.config.bucketSpeedRadPs * 1.15;
        } else if (this.motion.armCyclePhase === 'curl_bottom') {
          // Recoger completamente antebrazo y pala en el tope inferior antes de subir
          targetBoomVel = 0;
          targetStickVel = this.config.stickSpeedRadPs * 1.25;
          targetBucketVel = this.config.bucketSpeedRadPs * 1.45;
        }

        const blend = 1 - Math.exp(-12 * dt);
        this.motion.boomVel += (targetBoomVel - this.motion.boomVel) * blend;
        this.motion.stickVel += (targetStickVel - this.motion.stickVel) * blend;
        this.motion.bucketVel += (targetBucketVel - this.motion.bucketVel) * blend;
      }

      const curBoomVel = this.motion.boomVel;
      const curStickVel = this.motion.stickVel;
      const curBucketVel = this.motion.bucketVel;

      const nextBoom = clamp(
        this.pose.boomX + curBoomVel * dt,
        KINEMATIC_LIMITS.boomX.min,
        KINEMATIC_LIMITS.boomX.max,
      );
      const nextStick = clamp(
        this.pose.stickX + curStickVel * dt,
        KINEMATIC_LIMITS.stickX.min,
        KINEMATIC_LIMITS.stickX.max,
      );
      const nextBucket = clamp(
        this.pose.bucketX + curBucketVel * dt,
        KINEMATIC_LIMITS.bucketX.min,
        KINEMATIC_LIMITS.bucketX.max,
      );

      const candidateFk = computeArmPlanarKinematics({
        boomX: nextBoom,
        stickX: nextStick,
        bucketX: nextBucket,
      });

      const currentFk = computeArmPlanarKinematics(this.pose);
      const hitsFloor = candidateFk.minBucketY < KINEMATIC_LIMITS.floorMinYM;
      const movingHigher = candidateFk.minBucketY >= currentFk.minBucketY;

      if (this.motion.armCyclePhase === 'curl_bottom') {
        this.pose.stickX = nextStick;
        this.pose.bucketX = nextBucket;
        // Si al recoger la pala toca el suelo, compensar elevando ligeramente el boom para no penetrar y = 0
        let guard = 0;
        while (computeArmPlanarKinematics(this.pose).minBucketY < KINEMATIC_LIMITS.floorMinYM && guard < 10) {
          this.pose.boomX = clamp(
            this.pose.boomX - 0.01,
            KINEMATIC_LIMITS.boomX.min,
            KINEMATIC_LIMITS.boomX.max,
          );
          guard += 1;
        }
      } else if (!hitsFloor || (curBoomVel < 0 && movingHigher)) {
        this.pose.boomX = nextBoom;
        this.pose.stickX = nextStick;
        this.pose.bucketX = nextBucket;
      } else {
        const bucketOnlyFk = computeArmPlanarKinematics({
          boomX: this.pose.boomX,
          stickX: this.pose.stickX,
          bucketX: nextBucket,
        });
        if (bucketOnlyFk.minBucketY >= KINEMATIC_LIMITS.floorMinYM || bucketOnlyFk.minBucketY >= currentFk.minBucketY) {
          this.pose.bucketX = nextBucket;
        }
      }

      const eps = 0.015;
      if (this.motion.armCyclePhase === 'up') {
        const atTop =
          this.pose.boomX <= KINEMATIC_LIMITS.boomX.min + eps &&
          this.pose.stickX <= KINEMATIC_LIMITS.stickX.min + eps &&
          this.pose.bucketX <= KINEMATIC_LIMITS.bucketX.min + eps;
        if (atTop) {
          this.motion.armCyclePhase = 'down';
        }
      } else if (this.motion.armCyclePhase === 'down') {
        const atBottomLimit = this.pose.boomX >= KINEMATIC_LIMITS.boomX.max - eps;
        if (hitsFloor || atBottomLimit) {
          this.motion.armCyclePhase = 'curl_bottom';
          this.motion.boomVel = 0;
        }
      } else if (this.motion.armCyclePhase === 'curl_bottom') {
        const fullyCurled =
          this.pose.stickX >= KINEMATIC_LIMITS.stickX.max - eps &&
          this.pose.bucketX >= KINEMATIC_LIMITS.bucketX.max - eps;
        if (fullyCurled) {
          this.motion.armCyclePhase = 'up';
        }
      }
    }

    return this.getPoseSnapshot();
  }
}
