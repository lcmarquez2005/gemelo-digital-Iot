/**
 * Motor puro de geometría e interpretación de gestos (sin DOM, sin red, sin temporizadores).
 * Reutilizable directamente en CONTROL (Práctica 4.1) mediante adaptadores.
 *
 * Puntos anatómicos MediaPipe Hand Landmarker:
 * - 0: Muñeca
 * - 1–4: Pulgar (CMC, MCP, IP, TIP)
 * - 5–8: Índice (MCP, PIP, DIP, TIP)
 * - 9–12: Medio (MCP, PIP, DIP, TIP)
 * - 13–16: Anular (MCP, PIP, DIP, TIP)
 * - 17–20: Meñique (MCP, PIP, DIP, TIP)
 */

import { DEFAULT_CV_CONFIG } from './config.js';

export const HAND_LANDMARKS = Object.freeze({
  WRIST: 0,
  THUMB_CMC: 1,
  THUMB_MCP: 2,
  THUMB_IP: 3,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_PIP: 6,
  INDEX_DIP: 7,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_PIP: 10,
  MIDDLE_DIP: 11,
  MIDDLE_TIP: 12,
  RING_MCP: 13,
  RING_PIP: 14,
  RING_DIP: 15,
  RING_TIP: 16,
  PINKY_MCP: 17,
  PINKY_PIP: 18,
  PINKY_DIP: 19,
  PINKY_TIP: 20,
});

export const DEFAULT_CALIBRATION = Object.freeze({
  calibrated: false,
  handednessFlipped: false,
  leftNeutralVector: { ux: 0, uy: -1, uz: 0 },
  rightNeutralVector: { ux: 0, uy: -1, uz: 0 },
  baselinePalmLength: null,
});

/**
 * Distancia euclidiana 2D en el plano de la imagen.
 */
export function distance2D(a, b) {
  const dx = (a.x ?? 0) - (b.x ?? 0);
  const dy = (a.y ?? 0) - (b.y ?? 0);
  return Math.hypot(dx, dy);
}

/**
 * Distancia euclidiana 3D (x, y, z).
 */
export function distance3D(a, b) {
  const dx = (a.x ?? 0) - (b.x ?? 0);
  const dy = (a.y ?? 0) - (b.y ?? 0);
  const dz = (a.z ?? 0) - (b.z ?? 0);
  return Math.hypot(dx, dy, dz);
}

/**
 * Ángulo en grados en el vértice B formado por los puntos A-B-C.
 */
export function jointAngleDeg(a, b, c) {
  const bax = (a.x ?? 0) - (b.x ?? 0);
  const bay = (a.y ?? 0) - (b.y ?? 0);
  const baz = (a.z ?? 0) - (b.z ?? 0);
  const bcx = (c.x ?? 0) - (b.x ?? 0);
  const bcy = (c.y ?? 0) - (b.y ?? 0);
  const bcz = (c.z ?? 0) - (b.z ?? 0);

  const magBA = Math.hypot(bax, bay, baz);
  const magBC = Math.hypot(bcx, bcy, bcz);
  if (magBA < 1e-6 || magBC < 1e-6) return 0;

  const dot = bax * bcx + bay * bcy + baz * bcz;
  const cosTheta = Math.max(-1, Math.min(1, dot / (magBA * magBC)));
  return (Math.acos(cosTheta) * 180) / Math.PI;
}

/**
 * Resuelve la lateralidad anatómica ('Left' | 'Right') respetando espejo y calibración.
 */
export function resolveHandedness(rawHandedness, config = DEFAULT_CV_CONFIG, calibration = DEFAULT_CALIBRATION) {
  if (rawHandedness !== 'Left' && rawHandedness !== 'Right') {
    return 'Unknown';
  }
  const invertByInput = Boolean(config.swapHandednessWhenUnmirroredInput);
  const invertByCal = Boolean(calibration?.handednessFlipped);
  const shouldInvert = invertByInput !== invertByCal;
  if (!shouldInvert) return rawHandedness;
  return rawHandedness === 'Left' ? 'Right' : 'Left';
}

/**
 * Calcula vector normalizado 0->9 (muñeca a MCP medio), longitud de palma y relación 4-8 / palma.
 */
export function computePalmMetrics(landmarks, config = DEFAULT_CV_CONFIG) {
  const wrist = landmarks[HAND_LANDMARKS.WRIST];
  const middleMcp = landmarks[HAND_LANDMARKS.MIDDLE_MCP];
  const thumbTip = landmarks[HAND_LANDMARKS.THUMB_TIP];
  const indexTip = landmarks[HAND_LANDMARKS.INDEX_TIP];

  const palmLength = distance2D(wrist, middleMcp);
  const safePalm = Math.max(palmLength, 1e-6);

  // Ajustar signo horizontal si la vista es espejo para que +x corresponda a derecha del usuario
  const xSign = config.mirrorDisplay ? -1 : 1;
  const vx = ((middleMcp.x ?? 0) - (wrist.x ?? 0)) * xSign;
  const vy = (middleMcp.y ?? 0) - (wrist.y ?? 0);
  const vz = (middleMcp.z ?? 0) - (wrist.z ?? 0);
  const mag3D = Math.hypot(vx, vy, vz) || 1;

  const pinchDist = distance2D(thumbTip, indexTip);
  const pinchRatio = pinchDist / safePalm;

  return {
    palmLength,
    validScale: palmLength >= (config.minPalmLength ?? DEFAULT_CV_CONFIG.minPalmLength),
    vector09: {
      ux: vx / mag3D,
      uy: vy / mag3D,
      uz: vz / mag3D,
    },
    pinchDist,
    pinchRatio,
  };
}

/**
 * Determina extensión o flexión de los 5 dedos usando ángulos articulares y distancias normalizadas.
 */
export function computeFingerStates(landmarks, palmLength, config = DEFAULT_CV_CONFIG) {
  const wrist = landmarks[HAND_LANDMARKS.WRIST];
  const safePalm = Math.max(palmLength, 1e-6);
  const extDeg = config.extendedAngleDeg ?? DEFAULT_CV_CONFIG.extendedAngleDeg;
  const curlDeg = config.curledAngleDeg ?? DEFAULT_CV_CONFIG.curledAngleDeg;

  const evalFinger = (mcpIdx, pipIdx, dipIdx, tipIdx) => {
    const pipAngle = jointAngleDeg(landmarks[mcpIdx], landmarks[pipIdx], landmarks[dipIdx]);
    const dipAngle = jointAngleDeg(landmarks[pipIdx], landmarks[dipIdx], landmarks[tipIdx]);
    const minAngle = Math.min(pipAngle, dipAngle);
    const tipDist = distance2D(landmarks[tipIdx], wrist) / safePalm;
    const pipDist = distance2D(landmarks[pipIdx], wrist) / safePalm;
    const mcpDist = distance2D(landmarks[mcpIdx], wrist) / safePalm;

    const extended = minAngle >= extDeg && tipDist > pipDist * 1.04;
    const curled = minAngle <= curlDeg || tipDist < mcpDist * 1.15;
    return { extended, curled, pipAngle, dipAngle, tipDist };
  };

  // Pulgar: evaluar ángulo IP/MCP y separación respecto al MCP del meñique (17) y del índice (5)
  const thumbMcpAngle = jointAngleDeg(
    landmarks[HAND_LANDMARKS.THUMB_CMC],
    landmarks[HAND_LANDMARKS.THUMB_MCP],
    landmarks[HAND_LANDMARKS.THUMB_IP]
  );
  const thumbIpAngle = jointAngleDeg(
    landmarks[HAND_LANDMARKS.THUMB_MCP],
    landmarks[HAND_LANDMARKS.THUMB_IP],
    landmarks[HAND_LANDMARKS.THUMB_TIP]
  );
  const thumbToPinkyMcp =
    distance2D(landmarks[HAND_LANDMARKS.THUMB_TIP], landmarks[HAND_LANDMARKS.PINKY_MCP]) / safePalm;
  const thumbToIndexMcp =
    distance2D(landmarks[HAND_LANDMARKS.THUMB_TIP], landmarks[HAND_LANDMARKS.INDEX_MCP]) / safePalm;

  const thumbExtended = thumbIpAngle >= 135 && thumbMcpAngle >= 130 && thumbToPinkyMcp > 0.72 && thumbToIndexMcp > 0.45;
  const thumbCurled = !thumbExtended && (thumbToPinkyMcp < 0.65 || thumbIpAngle < 125);

  return {
    thumb: { extended: thumbExtended, curled: thumbCurled, mcpAngle: thumbMcpAngle, ipAngle: thumbIpAngle },
    index: evalFinger(5, 6, 7, 8),
    middle: evalFinger(9, 10, 11, 12),
    ring: evalFinger(13, 14, 15, 16),
    pinky: evalFinger(17, 18, 19, 20),
  };
}

/**
 * Construye una calibración neutral a partir de las manos detectadas en postura de reposo.
 */
export function createCalibrationFromHands(rawHands = [], config = DEFAULT_CV_CONFIG, prevCalibration = DEFAULT_CALIBRATION) {
  const next = {
    calibrated: false,
    handednessFlipped: Boolean(prevCalibration?.handednessFlipped),
    leftNeutralVector: { ...DEFAULT_CALIBRATION.leftNeutralVector },
    rightNeutralVector: { ...DEFAULT_CALIBRATION.rightNeutralVector },
    baselinePalmLength: prevCalibration?.baselinePalmLength ?? null,
  };

  for (const h of rawHands) {
    if (!h?.landmarks || h.landmarks.length < 21) continue;
    const side = resolveHandedness(h.rawHandedness, config, next);
    const metrics = computePalmMetrics(h.landmarks, config);
    if (!metrics.validScale) continue;
    if (side === 'Left') {
      next.leftNeutralVector = { ...metrics.vector09 };
      next.baselinePalmLength = metrics.palmLength;
      next.calibrated = true;
    } else if (side === 'Right') {
      next.rightNeutralVector = { ...metrics.vector09 };
      next.baselinePalmLength = next.baselinePalmLength ?? metrics.palmLength;
      next.calibrated = true;
    }
  }
  return next;
}

/**
 * Clasifica la mano IZQUIERDA (pares opuestos respecto a la mano derecha):
 * - Mano abierta (5 dedos): NEUTRAL_LEFT (reposo).
 * - Puño cerrado: FIST_LEFT (reposo; ambos puños = DETENER emergencia).
 * - Cerrar Pulgar: RETROCEDER (2).
 * - Cerrar Índice: GIRAR_IZQUIERDA (3).
 * - Cerrar Meñique: BAJAR_BRAZO (6).
 * - Cerrar Medio + Anular (o Pinza 4-8): CERRAR_PALA (8).
 * - Cerrar Medio + Anular + Meñique: TOGGLE_MUSIC (11).
 * - Cerrar 4 dedos (solo Pulgar abierto): TOGGLE_LIGHT (12).
 */
export function classifyLeftHand(metrics, fingers, config = DEFAULT_CV_CONFIG, _calibration = DEFAULT_CALIBRATION, previousSymbol = null) {
  const t = fingers.thumb.extended;
  const i = fingers.index.extended;
  const m = fingers.middle.extended;
  const r = fingers.ring.extended;
  const p = fingers.pinky.extended;

  const fourCurled = fingers.index.curled && fingers.middle.curled && fingers.ring.curled && fingers.pinky.curled;

  // 1. Puño cerrado izquierdo
  if (fourCurled && !t) {
    return { symbol: 'FIST_LEFT', commandName: null, codigo: null, isFist: true, isAmbiguous: false, heuristicScore: 0.92 };
  }

  // 2. Pinza 4-8 con histéresis -> CERRAR_PALA (8)
  const hystPinch = previousSymbol === 'CERRAR_PALA'
    ? (config.pinchExitRatio ?? DEFAULT_CV_CONFIG.pinchExitRatio)
    : (config.pinchEnterRatio ?? DEFAULT_CV_CONFIG.pinchEnterRatio);

  if (metrics.pinchRatio <= hystPinch && !(m && r && p)) {
    const score = Math.min(1, Math.max(0.65, 1 - metrics.pinchRatio));
    return { symbol: 'CERRAR_PALA', commandName: 'CERRAR_PALA', codigo: 8, isFist: false, isAmbiguous: false, heuristicScore: score, pinchActive: true };
  }

  // 3. Mano abierta (5 dedos) -> reposo neutral
  if (t && i && m && r && p) {
    return { symbol: 'NEUTRAL_LEFT', commandName: null, codigo: null, isFist: false, isAmbiguous: false, heuristicScore: 0.9 };
  }

  // 4. Cerrar Pulgar -> RETROCEDER (2)
  if (fingers.thumb.curled && i && m && r && p) {
    return { symbol: 'RETROCEDER', commandName: 'RETROCEDER', codigo: 2, isFist: false, isAmbiguous: false, heuristicScore: 0.88 };
  }

  // 5. Cerrar Índice -> GIRAR_IZQUIERDA (3)
  if (fingers.index.curled && m && r && p) {
    return { symbol: 'GIRAR_IZQUIERDA', commandName: 'GIRAR_IZQUIERDA', codigo: 3, isFist: false, isAmbiguous: false, heuristicScore: 0.88 };
  }

  // 6. Cerrar Meñique -> BAJAR_BRAZO (6)
  if (i && m && r && fingers.pinky.curled) {
    return { symbol: 'BAJAR_BRAZO', commandName: 'BAJAR_BRAZO', codigo: 6, isFist: false, isAmbiguous: false, heuristicScore: 0.88 };
  }

  // 7. Cerrar Medio + Anular (Índice y Meñique abiertos) -> CERRAR_PALA (8)
  if (i && fingers.middle.curled && fingers.ring.curled && p) {
    return { symbol: 'CERRAR_PALA', commandName: 'CERRAR_PALA', codigo: 8, isFist: false, isAmbiguous: false, heuristicScore: 0.88 };
  }

  // 8. Cerrar Medio + Anular + Meñique -> TOGGLE_MUSIC (11)
  if (i && fingers.middle.curled && fingers.ring.curled && fingers.pinky.curled) {
    return { symbol: 'TOGGLE_MUSIC', commandName: 'TOGGLE_MUSIC', codigo: 11, isFist: false, isAmbiguous: false, heuristicScore: 0.87 };
  }

  // 9. Cerrar 4 dedos (solo Pulgar abierto) -> TOGGLE_LIGHT (12)
  if (t && fourCurled) {
    return { symbol: 'TOGGLE_LIGHT', commandName: 'TOGGLE_LIGHT', codigo: 12, isFist: false, isAmbiguous: false, heuristicScore: 0.87 };
  }

  return { symbol: 'AMBIGUOUS_LEFT', commandName: null, codigo: null, isFist: false, isAmbiguous: true, heuristicScore: 0.3 };
}

/**
 * Clasifica la mano DERECHA (pares positivos respecto a la mano izquierda):
 * - Mano abierta (5 dedos): NEUTRAL_RIGHT (reposo).
 * - Puño cerrado: FIST_RIGHT (reposo; ambos puños = DETENER emergencia).
 * - Cerrar Pulgar: AVANZAR (1).
 * - Cerrar Índice: GIRAR_DERECHA (4).
 * - Cerrar Meñique: SUBIR_BRAZO (5).
 * - Cerrar Medio + Anular (o Pinza 4-8): ABRIR_PALA (7).
 * - Cerrar Medio + Anular + Meñique: ENCENDER (10).
 * - Cerrar 4 dedos (solo Pulgar abierto): TOGGLE_LIGHT (12).
 */
export function classifyRightHand(metrics, fingers, config = DEFAULT_CV_CONFIG, previousSymbol = null) {
  const t = fingers.thumb.extended;
  const i = fingers.index.extended;
  const m = fingers.middle.extended;
  const r = fingers.ring.extended;
  const p = fingers.pinky.extended;

  const fourCurled = fingers.index.curled && fingers.middle.curled && fingers.ring.curled && fingers.pinky.curled;

  // 1. Puño cerrado derecho
  if (fourCurled && !t) {
    return { symbol: 'FIST_RIGHT', commandName: null, codigo: null, isFist: true, isAmbiguous: false, heuristicScore: 0.92 };
  }

  // 2. Pinza Pulgar-Índice (4-8 / palma) con histéresis -> ABRIR_PALA (7)
  const hystPinch = previousSymbol === 'ABRIR_PALA'
    ? (config.pinchExitRatio ?? DEFAULT_CV_CONFIG.pinchExitRatio)
    : (config.pinchEnterRatio ?? DEFAULT_CV_CONFIG.pinchEnterRatio);

  if (metrics.pinchRatio <= hystPinch && !(m && r && p)) {
    const score = Math.min(1, Math.max(0.65, 1 - metrics.pinchRatio));
    return { symbol: 'ABRIR_PALA', commandName: 'ABRIR_PALA', codigo: 7, isFist: false, isAmbiguous: false, heuristicScore: score, pinchActive: true };
  }

  // 3. Mano abierta (5 dedos) -> reposo neutral
  if (t && i && m && r && p) {
    return { symbol: 'NEUTRAL_RIGHT', commandName: null, codigo: null, isFist: false, isAmbiguous: false, heuristicScore: 0.9 };
  }

  // 4. Cerrar Pulgar -> AVANZAR (1)
  if (fingers.thumb.curled && i && m && r && p) {
    return { symbol: 'AVANZAR', commandName: 'AVANZAR', codigo: 1, isFist: false, isAmbiguous: false, heuristicScore: 0.88 };
  }

  // 5. Cerrar Índice -> GIRAR_DERECHA (4)
  if (fingers.index.curled && m && r && p) {
    return { symbol: 'GIRAR_DERECHA', commandName: 'GIRAR_DERECHA', codigo: 4, isFist: false, isAmbiguous: false, heuristicScore: 0.88 };
  }

  // 6. Cerrar Meñique -> SUBIR_BRAZO (5)
  if (i && m && r && fingers.pinky.curled) {
    return { symbol: 'SUBIR_BRAZO', commandName: 'SUBIR_BRAZO', codigo: 5, isFist: false, isAmbiguous: false, heuristicScore: 0.88 };
  }

  // 7. Cerrar Medio + Anular (Índice y Meñique abiertos) -> ABRIR_PALA (7)
  if (i && fingers.middle.curled && fingers.ring.curled && p) {
    return { symbol: 'ABRIR_PALA', commandName: 'ABRIR_PALA', codigo: 7, isFist: false, isAmbiguous: false, heuristicScore: 0.88 };
  }

  // 8. Cerrar Medio + Anular + Meñique -> ENCENDER (10)
  if (i && fingers.middle.curled && fingers.ring.curled && fingers.pinky.curled) {
    return { symbol: 'ENCENDER', commandName: 'ENCENDER', codigo: 10, isFist: false, isAmbiguous: false, heuristicScore: 0.87 };
  }

  // 9. Cerrar 4 dedos (solo Pulgar abierto) -> TOGGLE_LIGHT (12)
  if (t && fourCurled) {
    return { symbol: 'TOGGLE_LIGHT', commandName: 'TOGGLE_LIGHT', codigo: 12, isFist: false, isAmbiguous: false, heuristicScore: 0.87 };
  }

  return { symbol: 'AMBIGUOUS_RIGHT', commandName: null, codigo: null, isFist: false, isAmbiguous: true, heuristicScore: 0.3 };
}

/**
 * Función pura principal: recibe detecciones de MediaPipe (hasta 2 manos), configuración,
 * calibración y estado previo; devuelve candidato único arbitrado y telemetría geométrica.
 */
export function evaluateHandsFrame({
  rawHands = [],
  config = DEFAULT_CV_CONFIG,
  calibration = DEFAULT_CALIBRATION,
  previousState = {},
} = {}) {
  if (!Array.isArray(rawHands) || rawHands.length === 0) {
    return {
      status: 'NO_HANDS',
      symbol: 'NO_HANDS',
      commandName: null,
      codigo: null,
      priority: 'NORMAL',
      isAmbiguous: false,
      hasConflict: false,
      heuristicScore: 0,
      hands: [],
      leftResult: null,
      rightResult: null,
    };
  }

  const parsedHands = [];
  for (const h of rawHands) {
    if (!h?.landmarks || h.landmarks.length < 21) continue;
    const handedness = resolveHandedness(h.rawHandedness, config, calibration);
    const metrics = computePalmMetrics(h.landmarks, config);
    if (!metrics.validScale) {
      parsedHands.push({
        handedness,
        handednessScore: h.handednessScore ?? 0,
        landmarks: h.landmarks,
        symbol: 'TOO_SMALL',
        isFist: false,
        isAmbiguous: true,
        metrics: { ...metrics, pinchActive: false },
        fingers: null,
      });
      continue;
    }

    const fingers = computeFingerStates(h.landmarks, metrics.palmLength, config);
    if (handedness === 'Left') {
      const res = classifyLeftHand(metrics, fingers, config, calibration, previousState.leftSymbol);
      parsedHands.push({
        handedness,
        handednessScore: h.handednessScore ?? 0,
        landmarks: h.landmarks,
        ...res,
        metrics: { ...metrics, pinchActive: false },
        fingers,
      });
    } else if (handedness === 'Right') {
      const res = classifyRightHand(metrics, fingers, config, previousState.rightSymbol);
      parsedHands.push({
        handedness,
        handednessScore: h.handednessScore ?? 0,
        landmarks: h.landmarks,
        ...res,
        metrics: { ...metrics, pinchActive: Boolean(res.pinchActive) },
        fingers,
      });
    } else {
      parsedHands.push({
        handedness: 'Unknown',
        handednessScore: h.handednessScore ?? 0,
        landmarks: h.landmarks,
        symbol: 'UNKNOWN_SIDE',
        commandName: null,
        codigo: null,
        isFist: false,
        isAmbiguous: true,
        heuristicScore: 0,
        metrics: { ...metrics, pinchActive: false },
        fingers,
      });
    }
  }

  const leftHands = parsedHands.filter((h) => h.handedness === 'Left');
  const rightHands = parsedHands.filter((h) => h.handedness === 'Right');
  const unknownHands = parsedHands.filter((h) => h.handedness === 'Unknown');

  // Lateralidad duplicada (p. ej. dos manos etiquetadas como misma lateralidad) -> ambiguo por seguridad
  if (leftHands.length > 1 || rightHands.length > 1 || unknownHands.length > 0) {
    return {
      status: 'AMBIGUOUS',
      symbol: 'AMBIGUOUS_HANDEDNESS',
      commandName: null,
      codigo: null,
      priority: 'NORMAL',
      isAmbiguous: true,
      hasConflict: false,
      heuristicScore: 0.2,
      hands: parsedHands,
      leftResult: leftHands[0] || null,
      rightResult: rightHands[0] || null,
    };
  }

  const left = leftHands[0] || null;
  const right = rightHands[0] || null;

  // Prioridad absoluta: ambos puños cerrados -> DETENER inmediato
  if (left?.isFist && right?.isFist) {
    return {
      status: 'EMERGENCY_STOP',
      symbol: 'BOTH_FISTS_STOP',
      commandName: 'DETENER',
      codigo: 9,
      priority: 'EMERGENCY',
      isAmbiguous: false,
      hasConflict: false,
      heuristicScore: Math.min(left.heuristicScore ?? 0.9, right.heuristicScore ?? 0.9),
      hands: parsedHands,
      leftResult: left,
      rightResult: right,
    };
  }

  const leftActive = Boolean(left && left.codigo !== null && left.codigo !== undefined);
  const rightActive = Boolean(right && right.codigo !== null && right.codigo !== undefined);

  // Conflicto: ambas manos solicitan movimientos activos al mismo tiempo -> arbitraje seguro STOP
  if (leftActive && rightActive) {
    return {
      status: 'CONFLICT',
      symbol: 'CONFLICT_STOP',
      commandName: 'DETENER',
      codigo: 9,
      priority: 'CONFLICT',
      isAmbiguous: false,
      hasConflict: true,
      heuristicScore: 1,
      hands: parsedHands,
      leftResult: left,
      rightResult: right,
    };
  }

  if (leftActive) {
    return {
      status: 'CANDIDATE',
      symbol: left.symbol,
      commandName: left.commandName,
      codigo: left.codigo,
      priority: 'NORMAL',
      isAmbiguous: false,
      hasConflict: false,
      heuristicScore: left.heuristicScore,
      hands: parsedHands,
      leftResult: left,
      rightResult: right,
    };
  }

  if (rightActive) {
    return {
      status: 'CANDIDATE',
      symbol: right.symbol,
      commandName: right.commandName,
      codigo: right.codigo,
      priority: 'NORMAL',
      isAmbiguous: false,
      hasConflict: false,
      heuristicScore: right.heuristicScore,
      hands: parsedHands,
      leftResult: left,
      rightResult: right,
    };
  }

  const anyAmbiguous = Boolean(left?.isAmbiguous || right?.isAmbiguous);
  return {
    status: anyAmbiguous ? 'AMBIGUOUS' : 'NEUTRAL',
    symbol: anyAmbiguous ? left?.symbol || right?.symbol || 'AMBIGUOUS' : left?.symbol || right?.symbol || 'NEUTRAL',
    commandName: null,
    codigo: null,
    priority: 'NORMAL',
    isAmbiguous: anyAmbiguous,
    hasConflict: false,
    heuristicScore: Math.max(left?.heuristicScore ?? 0, right?.heuristicScore ?? 0),
    hands: parsedHands,
    leftResult: left,
    rightResult: right,
  };
}
