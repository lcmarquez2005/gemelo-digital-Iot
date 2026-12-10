/**
 * Orquestador principal de CONTROL + Gemelo Digital 3D (Práctica 5.4).
 * Unifica visor Three.js, bucle único requestAnimationFrame con delta acotado,
 * las 4 fuentes de control, ApiClient, WsClient y TwinSyncManager.
 */

import {
  DEFAULT_CV_CONFIG,
  DEFAULT_SENSOR_CONFIG,
  loadPersistedSettings,
  savePersistedSettings,
  validateNetworkSettings,
} from './config.js';
import { ApiClient } from './api-client.js';
import { WsClient } from './ws-client.js';
import { TwinMotionController } from './twin-motion.js';
import { createTwinViewport } from './twin-model.js';
import { TwinSyncManager } from './twin-sync.js';
import { CONTROL_SOURCES, ControlArbiter } from './control-arbiter.js';
import { ManualInputController } from './manual-joystick.js';
import { CameraManager } from './camera.js';
import { HandTracker } from './hand-tracker.js';
import { DEFAULT_CALIBRATION, createCalibrationFromHands, evaluateHandsFrame } from './gesture-engine.js';
import { SensorManager } from './sensor-manager.js';
import { createCalibrationSnapshot, evaluateOrientationGesture } from './orientation-engine.js';
import { createShakeDetector } from './shake-engine.js';
import { AudioManager } from './audio-manager.js';
import { AiClient } from './ai-client.js';
import { TwinUi } from './ui.js';

const ui = new TwinUi();
let settings = loadPersistedSettings();

const motionController = new TwinMotionController();
const apiClient = new ApiClient({
  apiBaseUrl: settings.apiBaseUrl,
  vehicleId: settings.vehicleId,
  authToken: settings.authToken,
  guestToken: settings.guestToken,
});
const aiClient = new AiClient({
  voiceBaseUrl: settings.voiceBaseUrl,
  voiceToken: settings.voiceToken,
});

let wsClient = null;
let viewport = null;
let syncManager = null;
let arbiter = null;

// Estado de Visión por Computadora (5.1)
const cameraManager = new CameraManager();
const handTracker = new HandTracker();
let cvActive = false;
let cvCalibration = DEFAULT_CALIBRATION;
let cvDwellCandidate = null;
let cvDwellSinceMs = 0;
let cvLossSinceMs = null;
let cvLastDispatched = null;

// Estado de Sensores (5.2)
let sensorCalibration = null;
let sensorHoldActive = false;
let sensorDwellCandidate = null;
let sensorDwellSinceMs = 0;
let sensorLastCommand = 9;
let sensorPulseUntilMs = 0;
const shakeDetector = createShakeDetector(DEFAULT_SENSOR_CONFIG);

const sensorManager = new SensorManager({
  onReading: (reading) => handleSensorReading(reading),
  onStatus: (msg) => ui.log('INFO', `Sensores: ${msg}`),
  onLog: (lvl, msg) => ui.log(lvl, msg),
});

// Estado de Voz IA (5.3)
const audioManager = new AudioManager({
  onProgress: (elapsedMs, maxMs) => {
    const el = document.getElementById('voiceTimer');
    if (el) el.textContent = `${(elapsedMs / 1000).toFixed(1)} s / ${(maxMs / 1000).toFixed(1)} s`;
  },
  onAutoStop: () => finishVoiceRecording(),
  onWaveform: (samples) => drawVoiceWaveform(samples),
});

function refreshUi() {
  if (!syncManager || !arbiter) return;
  ui.updateSyncSnapshot(syncManager.getSnapshot(), arbiter.activeSource);
}

syncManager = new TwinSyncManager({
  vehicleId: settings.vehicleId,
  motionController,
  apiClient,
  onStatusUpdate: () => refreshUi(),
  onLog: (lvl, msg) => ui.log(lvl, msg),
});

arbiter = new ControlArbiter({
  initialSource: CONTROL_SOURCES.MANUAL,
  onDispatchCommand: async (cmd) => {
    const res = await syncManager.dispatchCommand(cmd);
    refreshUi();
    return res;
  },
  onSourceDeactivate: async (prevSource) => {
    if (prevSource === CONTROL_SOURCES.MANUAL) manualInput?.resetJoystick(false);
    if (prevSource === CONTROL_SOURCES.CV) stopCvMode();
    if (prevSource === CONTROL_SOURCES.SENSORES) stopSensorsMode();
    if (prevSource === CONTROL_SOURCES.VOZ_IA) cancelVoiceMode();
  },
  onStateChange: () => refreshUi(),
  onLog: (lvl, msg) => ui.log(lvl, msg),
});

wsClient = new WsClient({
  wsBaseUrl: settings.wsBaseUrl,
  vehicleId: settings.vehicleId,
  authToken: settings.authToken,
  onStatusChange: (status) => {
    const connected = status === 'CONNECTED';
    syncManager.updateHealth({ wsConnected: connected });
    if (connected) {
      syncManager.handleWsReconnect();
    }
  },
  onEvent: (payload) => {
    syncManager.handleWsEvent(payload, performance.now());
  },
  onDisconnectError: (reason) => {
    syncManager.handleWsDisconnect(reason);
  },
  onLog: (lvl, msg) => ui.log(lvl, msg),
});

// Inicializar Visor 3D Three.js
try {
  viewport = createTwinViewport(ui.el.twinViewport);
  viewport.model.applyPose(motionController.pose);
  ui.hideLoading();
  ui.log('INFO', 'Modelo 3D articulado PBR (escala 1:64) inicializado.');
} catch (err) {
  ui.showLoadingError(err?.message || 'WebGL no disponible');
  ui.log('ERROR', `No se pudo iniciar Three.js: ${err?.message}`);
}

window.addEventListener('resize', () => {
  viewport?.resize();
});

// Controles del Visor 3D
document.querySelectorAll('button[data-view]').forEach((btn) => {
  btn.addEventListener('click', () => {
    viewport?.setCameraPreset(btn.dataset.view);
  });
});

ui.el.btnResetCamera?.addEventListener('click', () => {
  viewport?.setCameraPreset('iso');
  ui.log('INFO', 'Cámara visual restablecida (sin modificar vehículo ni enviar órdenes).');
});

ui.el.btnResetPose?.addEventListener('click', () => {
  motionController.resetVisualPose();
  syncJointSlidersFromPose();
  ui.log('INFO', 'Pose visual del gemelo restablecida localmente (no es reset físico).');
});

ui.el.btnExportGlb?.addEventListener('click', async () => {
  if (!viewport) return;
  try {
    const blob = await viewport.exportGLBBlob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'excavadora_1_64_gemelo_digital.glb';
    a.click();
    URL.revokeObjectURL(url);
    ui.log('INFO', `Modelo .GLB exportado (${(blob.size / 1024).toFixed(1)} KB).`);
  } catch (err) {
    ui.log('ERROR', `Error exportando GLB: ${err?.message}`);
  }
});

ui.el.btnFullscreen?.addEventListener('click', () => {
  const target = ui.el.twinStageWrapper;
  if (!target) return;
  if (!document.fullscreenElement) {
    target.requestFullscreen?.().catch((err) => ui.log('WARN', `Fullscreen no disponible: ${err?.message}`));
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
});

// Modo DEMO / REAL y STOP prioritario
ui.el.btnModeDemo?.addEventListener('click', () => {
  syncManager.setMode('DEMO');
  refreshUi();
});

ui.el.btnModeReal?.addEventListener('click', () => {
  syncManager.setMode('REAL');
  refreshUi();
});

ui.el.toggleRealArm?.addEventListener('change', (e) => {
  if (e.target.checked) {
    const res = syncManager.armReal();
    if (!res.ok) e.target.checked = false;
  } else {
    syncManager.disarmReal('Desarmado manual desde interruptor');
  }
  refreshUi();
});

ui.el.btnStop?.addEventListener('click', () => {
  arbiter.submitFromSource(arbiter.activeSource, { codigo: 9, nombre: 'DETENER' });
});

ui.el.btnCheckHealth?.addEventListener('click', () => checkAwsHealth());
ui.el.btnClearConsole?.addEventListener('click', () => ui.clearConsole());

// Cambio de fuente de entrada (exclusión mutua estricta)
document.querySelectorAll('#sourceTabs button[data-source]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const next = btn.dataset.source;
    await arbiter.setActiveSource(next);
    ui.setSourceTab(next);
  });
});

// 1. Entrada Manual (Joystick + Cruceta + Teclado + Auxiliares + Sliders DEMO)
const manualInput = new ManualInputController({
  joystickBaseEl: document.getElementById('joystickBase'),
  joystickKnobEl: document.getElementById('joystickKnob'),
  dpadButtons: document.querySelectorAll('.dpad-grid button[data-codigo]'),
  isEnabled: () => arbiter.activeSource === CONTROL_SOURCES.MANUAL,
  onCommand: (cmd) => {
    arbiter.submitFromSource(CONTROL_SOURCES.MANUAL, cmd);
  },
});

document.querySelectorAll('.aux-cmd-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (arbiter.activeSource !== CONTROL_SOURCES.MANUAL) return;
    arbiter.submitFromSource(CONTROL_SOURCES.MANUAL, {
      codigo: Number(btn.dataset.codigo),
      nombre: btn.dataset.nombre,
    });
  });
});

document.getElementById('btnStartLocalDemo')?.addEventListener('click', () => {
  syncManager.startLocalDemoSequence();
});
document.getElementById('btnStopLocalDemo')?.addEventListener('click', () => {
  syncManager.cancelLocalDemo();
});

function bindJointSlider(id, jointKey) {
  const el = document.getElementById(id);
  el?.addEventListener('input', () => {
    if (syncManager.mode !== 'DEMO') {
      ui.log('WARN', 'Ajuste directo de articulación reservado a modo DEMO.');
      syncJointSlidersFromPose();
      return;
    }
    const rad = (Number(el.value) * Math.PI) / 180;
    motionController.setJointAngle(jointKey, rad);
  });
}
bindJointSlider('sliderTurret', 'turretY');
bindJointSlider('sliderBoom', 'boomX');
bindJointSlider('sliderStick', 'stickX');
bindJointSlider('sliderBucket', 'bucketX');

function syncJointSlidersFromPose() {
  const deg = (r) => Math.round((r * 180) / Math.PI);
  const p = motionController.pose;
  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el && document.activeElement !== el) el.value = String(v);
  };
  setVal('sliderTurret', deg(p.turretY));
  setVal('sliderBoom', deg(p.boomX));
  setVal('sliderStick', deg(p.stickX));
  setVal('sliderBucket', deg(p.bucketX));
}

// 2. Visión por Computadora (5.1)
const cvVideo = document.getElementById('cvVideo');
const cvCanvas = document.getElementById('cvCanvas');
const cvStatusBox = document.getElementById('cvStatusBox');

document.getElementById('btnCvStart')?.addEventListener('click', async () => {
  try {
    cvStatusBox.textContent = 'Iniciando cámara y modelo MediaPipe (21 landmarks)...';
    await cameraManager.start(cvVideo);
    await handTracker.init(DEFAULT_CV_CONFIG);
    cvActive = true;
    document.getElementById('btnCvStart').disabled = true;
    document.getElementById('btnCvStop').disabled = false;
    document.getElementById('btnCvCalibrate').disabled = false;
    cvStatusBox.textContent = 'Cámara y MediaPipe activos. Muestra mano abierta para reposo o gesto estable 250 ms.';
    ui.log('INFO', 'Visión por computadora activada.');
  } catch (err) {
    cvStatusBox.textContent = `Error cámara/MediaPipe: ${err?.message}`;
    ui.log('ERROR', err?.message || 'Error iniciando CV');
  }
});

document.getElementById('btnCvStop')?.addEventListener('click', () => stopCvMode());

document.getElementById('btnCvCalibrate')?.addEventListener('click', () => {
  const res = handTracker.detectFrame(cvVideo, performance.now(), 30);
  if (res?.landmarks?.length) {
    cvCalibration = createCalibrationFromHands(res, DEFAULT_CV_CONFIG);
    cvStatusBox.textContent = 'Calibración neutral de manos registrada.';
    ui.log('INFO', 'Calibración neutral CV completada.');
  } else {
    ui.log('WARN', 'Coloca al menos una mano frente a la cámara para calibrar.');
  }
});

function stopCvMode() {
  cvActive = false;
  cvDwellCandidate = null;
  cvLastDispatched = null;
  cameraManager.stop();
  const ctx = cvCanvas?.getContext('2d');
  if (ctx) ctx.clearRect(0, 0, cvCanvas.width, cvCanvas.height);
  const startBtn = document.getElementById('btnCvStart');
  const stopBtn = document.getElementById('btnCvStop');
  const calBtn = document.getElementById('btnCvCalibrate');
  if (startBtn) startBtn.disabled = false;
  if (stopBtn) stopBtn.disabled = true;
  if (calBtn) calBtn.disabled = true;
  if (cvStatusBox) cvStatusBox.textContent = 'Cámara cerrada.';
}

function processCvFrame(nowMs) {
  if (!cvActive || arbiter.activeSource !== CONTROL_SOURCES.CV) return;
  const detection = handTracker.detectFrame(cvVideo, nowMs, DEFAULT_CV_CONFIG.maxInferenceFps);
  if (!detection) return;

  handTracker.drawOverlay(cvCanvas, cvVideo, detection, DEFAULT_CV_CONFIG, cvCalibration);
  const evaluation = evaluateHandsFrame(detection, DEFAULT_CV_CONFIG, cvCalibration);

  if (evaluation.status === 'STOP_PRIORITY') {
    cvDwellCandidate = null;
    cvLossSinceMs = null;
    if (cvLastDispatched !== 9) {
      cvLastDispatched = 9;
      arbiter.submitFromSource(CONTROL_SOURCES.CV, { codigo: 9, nombre: 'DETENER' });
      cvStatusBox.textContent = 'DETENER prioritario (ambos puños cerrados).';
    }
    return;
  }

  if (evaluation.status === 'COMMAND' && evaluation.codigo !== 9) {
    cvLossSinceMs = null;
    if (cvDwellCandidate !== evaluation.codigo) {
      cvDwellCandidate = evaluation.codigo;
      cvDwellSinceMs = nowMs;
    } else if (nowMs - cvDwellSinceMs >= DEFAULT_CV_CONFIG.dwellMs && cvLastDispatched !== evaluation.codigo) {
      cvLastDispatched = evaluation.codigo;
      arbiter.submitFromSource(CONTROL_SOURCES.CV, {
        codigo: evaluation.codigo,
        nombre: evaluation.commandName,
      });
      cvStatusBox.textContent = `Gesto confirmado: ${evaluation.commandName} (${evaluation.codigo})`;
    }
    return;
  }

  // Neutral, ambiguo o sin manos -> tras 200 ms emitir STOP si había movimiento
  cvDwellCandidate = null;
  if (cvLastDispatched !== null && cvLastDispatched !== 9) {
    if (cvLossSinceMs === null) {
      cvLossSinceMs = nowMs;
    } else if (nowMs - cvLossSinceMs >= DEFAULT_CV_CONFIG.lossTimeoutMs) {
      cvLastDispatched = 9;
      cvLossSinceMs = null;
      arbiter.submitFromSource(CONTROL_SOURCES.CV, { codigo: 9, nombre: 'DETENER' });
      cvStatusBox.textContent = 'Reposo / pérdida de gesto -> DETENER.';
    }
  } else {
    cvStatusBox.textContent = evaluation.reason || 'Mano en reposo.';
  }
}

// 3. Sensores Inerciales (5.2)
const sensorReadout = document.getElementById('sensorReadout');
const btnSensorsHold = document.getElementById('btnSensorsHold');

document.getElementById('btnSensorsEnable')?.addEventListener('click', async () => {
  await sensorManager.enableSensors();
});

document.getElementById('btnSensorsCalibrate')?.addEventListener('click', () => {
  if (sensorManager.lastOrientation) {
    sensorCalibration = createCalibrationSnapshot(sensorManager.lastOrientation, sensorManager.getScreenAngle());
    ui.log('INFO', 'Postura neutral de giroscopio calibrada.');
  } else {
    sensorCalibration = createCalibrationSnapshot({ alpha: 0, beta: 0, gamma: 0, timestampMs: performance.now() }, 0);
    ui.log('INFO', 'Calibración neutral aplicada en centro de simulador.');
  }
});

if (btnSensorsHold) {
  const startHold = (e) => {
    e.preventDefault();
    sensorHoldActive = true;
    btnSensorsHold.classList.replace('btn-warning', 'btn-success');
    btnSensorsHold.textContent = 'Habilitación ACTIVA (suelta para STOP)';
  };
  const endHold = () => {
    if (!sensorHoldActive) return;
    sensorHoldActive = false;
    btnSensorsHold.classList.replace('btn-success', 'btn-warning');
    btnSensorsHold.textContent = 'Mantener para mover';
    sensorLastCommand = 9;
    arbiter.submitFromSource(CONTROL_SOURCES.SENSORES, { codigo: 9, nombre: 'DETENER' });
  };
  btnSensorsHold.addEventListener('pointerdown', startHold);
  btnSensorsHold.addEventListener('pointerup', endHold);
  btnSensorsHold.addEventListener('pointercancel', endHold);
}

const simBeta = document.getElementById('simBeta');
const simGamma = document.getElementById('simGamma');
const simAlpha = document.getElementById('simAlpha');
function pushSimulatorSample() {
  sensorManager.emitSimulatedOrientation({
    alpha: Number(simAlpha?.value || 0),
    beta: Number(simBeta?.value || 0),
    gamma: Number(simGamma?.value || 0),
  });
}
[simBeta, simGamma, simAlpha].forEach((el) => el?.addEventListener('input', pushSimulatorSample));
document.getElementById('btnSimReset')?.addEventListener('click', () => {
  if (simBeta) simBeta.value = '0';
  if (simGamma) simGamma.value = '0';
  if (simAlpha) simAlpha.value = '0';
  pushSimulatorSample();
});
document.getElementById('btnSimShakeUp')?.addEventListener('click', () => {
  if (arbiter.activeSource === CONTROL_SOURCES.SENSORES && sensorHoldActive) {
    sensorPulseUntilMs = performance.now() + DEFAULT_SENSOR_CONFIG.pulseDurationMs;
    arbiter.submitFromSource(CONTROL_SOURCES.SENSORES, { codigo: 5, nombre: 'SUBIR_BRAZO', durationMs: 500 });
  }
});
document.getElementById('btnSimShakeDown')?.addEventListener('click', () => {
  if (arbiter.activeSource === CONTROL_SOURCES.SENSORES && sensorHoldActive) {
    sensorPulseUntilMs = performance.now() + DEFAULT_SENSOR_CONFIG.pulseDurationMs;
    arbiter.submitFromSource(CONTROL_SOURCES.SENSORES, { codigo: 6, nombre: 'BAJAR_BRAZO', durationMs: 500 });
  }
});

function handleSensorReading(reading) {
  if (arbiter.activeSource !== CONTROL_SOURCES.SENSORES) return;
  const nowMs = reading.timestampMs || performance.now();

  if (reading.orientation && sensorReadout) {
    const o = reading.orientation;
    sensorReadout.textContent = `α: ${o.alpha.toFixed(1)}° · β: ${o.beta.toFixed(1)}° · γ: ${o.gamma.toFixed(1)}°`;
  }

  if (!sensorHoldActive) return;

  if (reading.motion?.linearAcc) {
    const shake = shakeDetector.update({
      linearAcc: reading.motion.linearAcc,
      orientation: reading.orientation,
      timestampMs: nowMs,
      reliable: reading.motion.reliable !== false,
    });
    if (shake.detected) {
      sensorPulseUntilMs = nowMs + DEFAULT_SENSOR_CONFIG.pulseDurationMs;
      arbiter.submitFromSource(CONTROL_SOURCES.SENSORES, {
        codigo: shake.codigo,
        nombre: shake.commandName,
        durationMs: DEFAULT_SENSOR_CONFIG.pulseDurationMs,
      });
      return;
    }
  }

  if (nowMs < sensorPulseUntilMs || !reading.orientation) return;

  const evalOrient = evaluateOrientationGesture(
    reading.orientation,
    sensorCalibration,
    sensorManager.getScreenAngle(),
    DEFAULT_SENSOR_CONFIG,
    sensorLastCommand === 9 ? 'NEUTRAL' : String(sensorLastCommand),
  );

  const candidateCode = evalOrient.codigo;
  if (candidateCode !== sensorDwellCandidate) {
    sensorDwellCandidate = candidateCode;
    sensorDwellSinceMs = nowMs;
  } else if (nowMs - sensorDwellSinceMs >= DEFAULT_SENSOR_CONFIG.dwellMs && candidateCode !== sensorLastCommand) {
    sensorLastCommand = candidateCode;
    arbiter.submitFromSource(CONTROL_SOURCES.SENSORES, {
      codigo: candidateCode,
      nombre: evalOrient.commandName,
    });
  }
}

function stopSensorsMode() {
  sensorHoldActive = false;
  if (btnSensorsHold) {
    btnSensorsHold.classList.remove('btn-success');
    btnSensorsHold.classList.add('btn-warning');
    btnSensorsHold.textContent = 'Mantener para mover';
  }
  sensorManager.disableSensors();
}

// 4. IA por Voz (5.3)
const voiceWaveform = document.getElementById('voiceWaveform');
const txtVoiceTranscript = document.getElementById('txtVoiceTranscript');
const txtVoiceProposal = document.getElementById('txtVoiceProposal');
const btnVoiceRecord = document.getElementById('btnVoiceRecord');
const btnVoiceFinish = document.getElementById('btnVoiceFinish');
const btnVoiceCancel = document.getElementById('btnVoiceCancel');
const btnVoiceConfirm = document.getElementById('btnVoiceConfirm');
const btnVoiceDiscard = document.getElementById('btnVoiceDiscard');

function drawVoiceWaveform(samples) {
  if (!voiceWaveform) return;
  const ctx = voiceWaveform.getContext('2d');
  const { width, height } = voiceWaveform;
  ctx.fillStyle = '#020617';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < samples.length; i++) {
    const x = (i / Math.max(1, samples.length - 1)) * width;
    const y = (samples[i] / 255) * height;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

btnVoiceRecord?.addEventListener('click', async () => {
  try {
    await audioManager.startRecording();
    btnVoiceRecord.disabled = true;
    btnVoiceFinish.disabled = false;
    btnVoiceCancel.disabled = false;
    txtVoiceProposal.textContent = 'Grabando voz...';
  } catch (err) {
    ui.log('ERROR', err?.message || 'Error iniciando micrófono');
  }
});

btnVoiceFinish?.addEventListener('click', () => finishVoiceRecording());
btnVoiceCancel?.addEventListener('click', () => cancelVoiceMode());

async function finishVoiceRecording() {
  if (!audioManager.isRecording) return;
  btnVoiceFinish.disabled = true;
  btnVoiceCancel.disabled = true;
  try {
    const { blob, mimeType, durationS } = await audioManager.stopRecording();
    btnVoiceRecord.disabled = false;
    txtVoiceProposal.textContent = 'Interpretando audio con IA...';
    const provider = document.getElementById('selectVoiceProvider')?.value || 'gemini';
    const res = await aiClient.interpretAudio({ blob, mimeType, durationS, provider });
    handleVoiceResponse(res);
  } catch (err) {
    btnVoiceRecord.disabled = false;
    ui.log('ERROR', err?.message || 'Error deteniendo audio');
  }
}

function cancelVoiceMode() {
  audioManager.cancelRecording();
  if (btnVoiceRecord) btnVoiceRecord.disabled = false;
  if (btnVoiceFinish) btnVoiceFinish.disabled = true;
  if (btnVoiceCancel) btnVoiceCancel.disabled = true;
  arbiter.discardVoiceProposal();
  updateVoiceProposalUi();
}

document.getElementById('btnVoiceSendText')?.addEventListener('click', async () => {
  const input = document.getElementById('inputVoiceText');
  const text = input?.value?.trim();
  if (!text) return;
  const provider = document.getElementById('selectVoiceProvider')?.value || 'gemini';
  txtVoiceProposal.textContent = 'Interpretando texto con IA...';
  const res = await aiClient.interpretText({ textInput: text, provider });
  handleVoiceResponse(res);
});

function handleVoiceResponse(res) {
  if (!res.ok) {
    txtVoiceProposal.textContent = `Error servicio IA: ${res.error}`;
    ui.log('ERROR', res.error);
    return;
  }
  const staged = arbiter.stageVoiceProposal(res.data);
  if (!staged.ok) {
    txtVoiceTranscript.textContent = res.data?.transcripcion || '—';
    txtVoiceProposal.textContent = `Rechazado: ${staged.reason}`;
    ui.log('WARN', `Propuesta IA rechazada: ${staged.reason}`);
  }
  updateVoiceProposalUi();
}

function updateVoiceProposalUi() {
  const p = arbiter.pendingVoiceProposal;
  if (!p) {
    if (btnVoiceConfirm) btnVoiceConfirm.disabled = true;
    if (btnVoiceDiscard) btnVoiceDiscard.disabled = true;
    return;
  }
  txtVoiceTranscript.textContent = `"${p.transcripcion}"`;
  txtVoiceProposal.textContent = `${p.codigo} (cód. ${p.codigo_numerico}) · ${p.duracion_ms} ms · ${p.proveedor}`;
  btnVoiceConfirm.disabled = false;
  btnVoiceDiscard.disabled = false;
}

btnVoiceConfirm?.addEventListener('click', async () => {
  await arbiter.confirmVoiceProposal();
  updateVoiceProposalUi();
});

btnVoiceDiscard?.addEventListener('click', () => {
  arbiter.discardVoiceProposal();
  txtVoiceProposal.textContent = 'Propuesta descartada.';
  updateVoiceProposalUi();
});

// Configuración de red
function populateSettingsForm() {
  document.getElementById('cfgApiUrl').value = settings.apiBaseUrl;
  document.getElementById('cfgWsUrl').value = settings.wsBaseUrl;
  document.getElementById('cfgVoiceUrl').value = settings.voiceBaseUrl;
  document.getElementById('cfgVehicleId').value = String(settings.vehicleId);
}
populateSettingsForm();

document.getElementById('settingsForm')?.addEventListener('submit', (e) => {
  e.preventDefault();
  try {
    settings = validateNetworkSettings({
      apiBaseUrl: document.getElementById('cfgApiUrl').value,
      wsBaseUrl: document.getElementById('cfgWsUrl').value,
      voiceBaseUrl: document.getElementById('cfgVoiceUrl').value,
      vehicleId: document.getElementById('cfgVehicleId').value,
      authToken: document.getElementById('cfgAuthToken').value,
      guestToken: document.getElementById('cfgGuestToken').value,
      voiceToken: document.getElementById('cfgVoiceToken').value,
    });
    savePersistedSettings(settings);
    apiClient.updateSettings(settings);
    aiClient.updateSettings(settings);
    syncManager.setVehicleId(settings.vehicleId);
    wsClient.updateSettings(settings);
    checkAwsHealth();
    ui.log('INFO', 'Configuración de red actualizada.');
  } catch (err) {
    ui.log('ERROR', err?.message || 'Configuración inválida');
  }
});

document.getElementById('btnResetSettings')?.addEventListener('click', () => {
  localStorage.removeItem('CONTROL_TWIN_P5_4_SETTINGS_V1');
  settings = loadPersistedSettings();
  populateSettingsForm();
  apiClient.updateSettings(settings);
  aiClient.updateSettings(settings);
  syncManager.setVehicleId(settings.vehicleId);
  wsClient.updateSettings(settings);
  ui.log('INFO', 'Configuración restaurada a valores por defecto.');
});

async function checkAwsHealth() {
  const healthRes = await apiClient.checkHealth();
  const catRes = await apiClient.fetchCatalog(settings.vehicleId);
  const apiOk = Boolean(healthRes.ok || catRes.ok);
  let rdsStatus = 'Sin verificar';
  if (catRes.ok && Array.isArray(catRes.data) && catRes.data.length > 0) {
    // El endpoint /status lee status.json, pero /comandos consulta RDS; indicamos con rigor técnico
    rdsStatus = 'Sin verificar (catálogo RDS OK)';
  }
  syncManager.updateHealth({ apiAvailable: apiOk, rdsStatus });
  ui.log(apiOk ? 'INFO' : 'WARN', apiOk ? 'API AWS EC2 disponible.' : `API AWS no disponible: ${healthRes.error || catRes.error}`);
}

// Bucle único requestAnimationFrame con delta en segundos y medición de FPS
let lastFrameMs = performance.now();
let fpsFrames = 0;
let fpsWindowStartMs = lastFrameMs;
let currentFps = 60;

function animate(nowMs) {
  const dtSeconds = Math.max(0, (nowMs - lastFrameMs) / 1000);
  lastFrameMs = nowMs;

  if (cvActive && arbiter.activeSource === CONTROL_SOURCES.CV) {
    processCvFrame(nowMs);
  }

  const snapshot = motionController.step(dtSeconds, nowMs);
  if (viewport) {
    viewport.model.applyPose(snapshot);
    viewport.render();
    syncManager.markFrameRendered(performance.now());
  }

  syncJointSlidersFromPose();

  fpsFrames += 1;
  if (nowMs - fpsWindowStartMs >= 500) {
    currentFps = Math.round((fpsFrames * 1000) / (nowMs - fpsWindowStartMs));
    fpsFrames = 0;
    fpsWindowStartMs = nowMs;
    ui.updateTelemetryHud(snapshot, currentFps);
  }

  requestAnimationFrame(animate);
}

// Seguridad al ocultar pestaña: detener movimiento activo
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    manualInput.resetJoystick(false);
    stopSensorsMode();
    arbiter.submitFromSource(arbiter.activeSource, { codigo: 9, nombre: 'DETENER' });
  }
});

// Arranque inicial seguro (DEMO predeterminado + conexión WSS de monitoreo)
refreshUi();
checkAwsHealth();
wsClient.connect();
requestAnimationFrame(animate);
