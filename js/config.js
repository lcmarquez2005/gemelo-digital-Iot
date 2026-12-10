/**
 * Configuración centralizada de CONTROL + Gemelo Digital 3D (Práctica 5.4).
 * Consolida contratos reales de AWS EC2, catálogo RDS, límites cinemáticos y parámetros de las 4 fuentes.
 * No almacena secretos de IA, AWS ni RDS.
 */

export const STORAGE_KEY = 'CONTROL_TWIN_P5_4_SETTINGS_V1';

export const DEFAULT_COMMAND_CATALOG = Object.freeze([
  { id_comando: 1, nombre: 'AVANZAR', codigo: 1, descripcion: 'Mover el vehículo hacia adelante', activo: true },
  { id_comando: 2, nombre: 'RETROCEDER', codigo: 2, descripcion: 'Mover el vehículo hacia atrás', activo: true },
  { id_comando: 3, nombre: 'GIRAR_IZQUIERDA', codigo: 3, descripcion: 'Giro hacia la izquierda', activo: true },
  { id_comando: 4, nombre: 'GIRAR_DERECHA', codigo: 4, descripcion: 'Giro hacia la derecha', activo: true },
  { id_comando: 5, nombre: 'SUBIR_BRAZO', codigo: 5, descripcion: 'Elevar el brazo', activo: true },
  { id_comando: 6, nombre: 'BAJAR_BRAZO', codigo: 6, descripcion: 'Descender el brazo', activo: true },
  { id_comando: 7, nombre: 'ABRIR_PALA', codigo: 7, descripcion: 'Rotar cabina derecha / abrir pala', activo: true },
  { id_comando: 8, nombre: 'CERRAR_PALA', codigo: 8, descripcion: 'Rotar cabina izquierda / cerrar pala', activo: true },
  { id_comando: 9, nombre: 'DETENER', codigo: 9, descripcion: 'Detener cualquier movimiento', activo: true },
  { id_comando: 11, nombre: 'ENCENDER', codigo: 10, descripcion: 'Encender el vehículo o sistema', activo: true },
  { id_comando: 12, nombre: 'TOGGLE_MUSIC', codigo: 11, descripcion: 'Alternar reproducción de música', activo: true },
  { id_comando: 13, nombre: 'TOGGLE_LIGHT', codigo: 12, descripcion: 'Alternar luces del vehículo', activo: true },
]);

export const TWIN_DEFAULT_CONFIG = Object.freeze({
  maxDeltaS: 0.05,
  commandDefaultDurationMs: 1200,
  commandMaxDurationMs: 4000,
  rateLimitMinMs: 75,
  trackSeparationM: 0.034,
  linearSpeedMps: 0.065,
  turnTrackSpeedMps: 0.032,
  turretSpeedRadPs: 1.05,
  boomSpeedRadPs: 0.62,
  stickSpeedRadPs: 0.85,
  bucketSpeedRadPs: 1.15,
});

/**
 * Tabla real de mapeo de códigos RDS a cinemática del gemelo digital.
 */
export const MOVEMENT_SPEC_TABLE = Object.freeze({
  1: { codigo: 1, nombre: 'AVANZAR', target: 'tracks', direction: 'forward', defaultDurationMs: 1500 },
  2: { codigo: 2, nombre: 'RETROCEDER', target: 'tracks', direction: 'backward', defaultDurationMs: 1500 },
  3: { codigo: 3, nombre: 'GIRAR_IZQUIERDA', target: 'tracks', direction: 'left', defaultDurationMs: 1200 },
  4: { codigo: 4, nombre: 'GIRAR_DERECHA', target: 'tracks', direction: 'right', defaultDurationMs: 1200 },
  5: { codigo: 5, nombre: 'SUBIR_BRAZO', target: 'boom_stick', direction: 'up', defaultDurationMs: 1400 },
  6: { codigo: 6, nombre: 'BAJAR_BRAZO', target: 'boom_stick', direction: 'down', defaultDurationMs: 1400 },
  7: { codigo: 7, nombre: 'ABRIR_PALA', alias: 'ROTAR_DERECHA', target: 'turret_bucket', direction: 'right_open', defaultDurationMs: 1200 },
  8: { codigo: 8, nombre: 'CERRAR_PALA', alias: 'ROTAR_IZQUIERDA', target: 'turret_bucket', direction: 'left_close', defaultDurationMs: 1200 },
  9: { codigo: 9, nombre: 'DETENER', target: 'all', direction: 'stop', defaultDurationMs: 0 },
  10: { codigo: 10, nombre: 'ENCENDER', target: 'power', direction: 'toggle', defaultDurationMs: 0 },
  11: { codigo: 11, nombre: 'TOGGLE_MUSIC', target: 'music', direction: 'toggle', defaultDurationMs: 0 },
  12: { codigo: 12, nombre: 'TOGGLE_LIGHT', target: 'light', direction: 'toggle', defaultDurationMs: 0 },
});

export const MEDIAPIPE_CONFIG = Object.freeze({
  moduleUrl: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs',
  wasmBaseUrl: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm',
  modelAssetUrl:
    'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
});

export const DEFAULT_CV_CONFIG = Object.freeze({
  numHands: 2,
  minHandDetectionConfidence: 0.6,
  minHandPresenceConfidence: 0.6,
  minTrackingConfidence: 0.6,
  maxInferenceFps: 24,
  dwellMs: 250,
  lossTimeoutMs: 200,
  pinchOpenThreshold: 0.36,
  pinchCloseThreshold: 0.48,
  fingerCurlAngleDeg: 138,
  fingerExtendAngleDeg: 156,
  thumbCurlAngleDeg: 145,
  thumbExtendAngleDeg: 160,
  mirrorPreview: true,
  swapHandednessWhenUnmirroredInput: true,
});

export const DEFAULT_SENSOR_CONFIG = Object.freeze({
  driveDeadzoneDeg: 10,
  turretDeadzoneDeg: 15,
  hysteresisDeg: 3,
  dwellMs: 250,
  shakeThresholdMps2: 5.0,
  shakeMinGapMs: 80,
  shakeMaxWindowMs: 320,
  shakeCooldownMs: 800,
  pulseDurationMs: 500,
  smoothingAlpha: 0.35,
  gravityFilterAlpha: 0.85,
  sensorTimeoutMs: 1200,
});

export const AUDIO_LIMITS = Object.freeze({
  maxDurationMs: 8000,
  maxBytes: 2 * 1024 * 1024,
  preferredMimeTypes: [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ],
});

export const DEFAULT_NETWORK_CONFIG = Object.freeze({
  vehicleId: 1,
  originTag: 'GEMELO_CONTROL',
  requestTimeoutMs: 6500,
  aiTimeoutMs: 16000,
  wsReconnectBaseMs: 2000,
  wsReconnectMaxMs: 30000,
  wsReconnectMaxAttempts: 6,
  wsHeartbeatMs: 15000,
});

export function getDefaultApiBaseUrl() {
  if (typeof window === 'undefined') return 'https://54.82.137.170';
  const { hostname, protocol } = window.location;
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return '/api';
  }
  return protocol === 'https:' ? 'https://54.82.137.170' : '/api';
}

export function getDefaultVoiceBaseUrl() {
  if (typeof window === 'undefined') return 'https://54.82.137.170';
  const { hostname, protocol } = window.location;
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return '/voice-api';
  }
  return protocol === 'https:' ? 'https://54.82.137.170' : '/voice-api';
}

export function getDefaultWsBaseUrl() {
  return 'wss://54.82.137.170';
}

export function validateNetworkSettings(
  input = {},
  pageProtocol = typeof window !== 'undefined' ? window.location.protocol : 'https:',
) {
  const vehicleId = Number(input.vehicleId ?? DEFAULT_NETWORK_CONFIG.vehicleId);
  if (!Number.isInteger(vehicleId) || vehicleId < 1) {
    throw new Error('El ID de vehículo debe ser un entero positivo (>= 1).');
  }

  const normalizeHttp = (raw, fallback, label) => {
    const val = String(raw ?? fallback).trim().replace(/\/+$/, '');
    if (!val) throw new Error(`${label} no puede estar vacío.`);
    if (!val.startsWith('/')) {
      const parsed = new URL(val);
      if (pageProtocol === 'https:' && parsed.protocol !== 'https:') {
        throw new Error(`Seguridad (Mixed Content): ${label} debe usar https://.`);
      }
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error(`${label} debe usar https://, http:// o ruta relativa.`);
      }
    }
    return val;
  };

  const apiBaseUrl = normalizeHttp(input.apiBaseUrl, getDefaultApiBaseUrl(), 'API REST');
  const voiceBaseUrl = normalizeHttp(input.voiceBaseUrl, getDefaultVoiceBaseUrl(), 'Servicio Auxiliar IA');

  const wsBaseUrl = String(input.wsBaseUrl ?? getDefaultWsBaseUrl()).trim().replace(/\/+$/, '');
  const parsedWs = new URL(wsBaseUrl);
  if (pageProtocol === 'https:' && parsedWs.protocol !== 'wss:') {
    throw new Error('Seguridad (Mixed Content): WebSocket debe usar wss:// en páginas HTTPS.');
  }
  if (parsedWs.protocol !== 'wss:' && parsedWs.protocol !== 'ws:') {
    throw new Error('La URL de WebSocket debe usar wss:// o ws://.');
  }

  return {
    vehicleId,
    apiBaseUrl,
    voiceBaseUrl,
    wsBaseUrl,
    authToken: String(input.authToken || '').trim(),
    guestToken: String(input.guestToken || '').trim(),
    voiceToken: String(input.voiceToken || '').trim(),
  };
}

export function loadPersistedSettings() {
  const defaults = {
    vehicleId: DEFAULT_NETWORK_CONFIG.vehicleId,
    apiBaseUrl: getDefaultApiBaseUrl(),
    voiceBaseUrl: getDefaultVoiceBaseUrl(),
    wsBaseUrl: getDefaultWsBaseUrl(),
    authToken: '',
    guestToken: '',
    voiceToken: '',
  };
  if (typeof window === 'undefined' || !window.localStorage) return defaults;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return validateNetworkSettings({ ...defaults, ...parsed });
  } catch {
    return defaults;
  }
}

export function savePersistedSettings(settings) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    // Nunca persistir tokens sensibles en claro en almacenamiento duradero.
    const { voiceToken, authToken, guestToken, ...safeToPersist } = settings;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(safeToPersist));
  } catch {
    // Ignorar errores de cuota.
  }
}
