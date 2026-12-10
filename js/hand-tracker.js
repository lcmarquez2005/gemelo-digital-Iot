/**
 * Módulo de detección de 21 puntos anatómicos por mano con MediaPipe Tasks Vision.
 * Opera en modo VIDEO con numHands: 2, control de FPS, inferencia sin duplicados y dibujo en Canvas.
 */

import { MEDIAPIPE_CONFIG } from './config.js';

export const HAND_CONNECTIONS = Object.freeze([
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
]);

export class HandTracker {
  constructor(mediapipeConfig = MEDIAPIPE_CONFIG) {
    this.mediapipeConfig = mediapipeConfig;
    this.landmarker = null;
    this.initPromise = null;
    this.lastVideoTime = -1;
    this.lastInferenceAtMs = 0;
    this.lastTimestampMs = 0;
    this.delegateUsed = null;
  }

  /**
   * Inicializa HandLandmarker en modo VIDEO con fallback automático GPU -> CPU.
   */
  async init(cvConfig = {}) {
    if (this.landmarker) return this.landmarker;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const visionModule = await import(this.mediapipeConfig.moduleUrl);
      const { HandLandmarker, FilesetResolver } = visionModule;

      if (!HandLandmarker || !FilesetResolver) {
        throw new Error('No se pudo cargar HandLandmarker o FilesetResolver de @mediapipe/tasks-vision.');
      }

      const fileset = await FilesetResolver.forVisionTasks(this.mediapipeConfig.wasmBaseUrl);
      const commonOptions = {
        runningMode: 'VIDEO',
        numHands: cvConfig.numHands ?? 2,
        minHandDetectionConfidence: cvConfig.minHandDetectionConfidence ?? 0.6,
        minHandPresenceConfidence: cvConfig.minHandPresenceConfidence ?? 0.6,
        minTrackingConfidence: cvConfig.minTrackingConfidence ?? 0.6,
      };

      try {
        this.landmarker = await HandLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: this.mediapipeConfig.modelAssetUrl,
            delegate: 'GPU',
          },
          ...commonOptions,
        });
        this.delegateUsed = 'GPU';
      } catch {
        this.landmarker = await HandLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: this.mediapipeConfig.modelAssetUrl,
            delegate: 'CPU',
          },
          ...commonOptions,
        });
        this.delegateUsed = 'CPU';
      }

      return this.landmarker;
    })();

    try {
      return await this.initPromise;
    } catch (err) {
      this.initPromise = null;
      throw err;
    }
  }

  /**
   * Ejecuta detectForVideo únicamente cuando hay un fotograma nuevo y respetando límite de FPS.
   */
  detectFrame(videoEl, nowMs = performance.now(), maxFps = 24) {
    if (!this.landmarker || !videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0) {
      return null;
    }

    if (videoEl.currentTime === this.lastVideoTime) {
      return null;
    }

    const minIntervalMs = maxFps > 0 ? 1000 / maxFps : 0;
    if (minIntervalMs > 0 && nowMs - this.lastInferenceAtMs < minIntervalMs) {
      return null;
    }

    this.lastVideoTime = videoEl.currentTime;
    this.lastInferenceAtMs = nowMs;

    // MediaPipe exige marcas de tiempo estrictamente crecientes
    const monotonicMs = Math.max(nowMs, this.lastTimestampMs + 0.1);
    this.lastTimestampMs = monotonicMs;

    const rawResult = this.landmarker.detectForVideo(videoEl, monotonicMs);
    return HandTracker.normalizeResult(rawResult);
  }

  /**
   * Convierte el resultado de MediaPipe a una estructura limpia para el motor de gestos.
   */
  static normalizeResult(rawResult) {
    if (!rawResult || !Array.isArray(rawResult.landmarks)) {
      return [];
    }
    return rawResult.landmarks.map((landmarks, idx) => {
      const cat = rawResult.handednesses?.[idx]?.[0] || rawResult.handedness?.[idx]?.[0] || {};
      return {
        landmarks,
        rawHandedness: cat.categoryName || 'Unknown',
        handednessScore: typeof cat.score === 'number' ? cat.score : 0,
      };
    });
  }

  /**
   * Sincroniza tamaño del Canvas al video real y dibuja 21 puntos, conexiones, vector 0->9 y pinza 4-8.
   */
  drawOverlay(canvasEl, videoEl, evaluation, { mirrorDisplay = true } = {}) {
    if (!canvasEl || !videoEl) return;
    const width = videoEl.videoWidth || canvasEl.width;
    const height = videoEl.videoHeight || canvasEl.height;
    if (!width || !height) return;

    if (canvasEl.width !== width || canvasEl.height !== height) {
      canvasEl.width = width;
      canvasEl.height = height;
    }

    const ctx = canvasEl.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    if (!evaluation || !Array.isArray(evaluation.hands) || evaluation.hands.length === 0) {
      return;
    }

    const toPx = (lm) => ({
      x: (mirrorDisplay ? 1 - lm.x : lm.x) * width,
      y: lm.y * height,
    });

    for (const hand of evaluation.hands) {
      const isLeft = hand.handedness === 'Left';
      const primaryColor = isLeft ? '#38bdf8' : '#f59e0b';
      const accentColor = hand.isFist ? '#ef4444' : '#22c55e';
      const points = hand.landmarks.map(toPx);

      // Conexiones anatómicas
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = primaryColor;
      for (const [a, b] of HAND_CONNECTIONS) {
        const pa = points[a];
        const pb = points[b];
        if (!pa || !pb) continue;
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();
      }

      // Vector de inclinación 0 -> 9
      const wrist = points[0];
      const middleMcp = points[9];
      if (wrist && middleMcp) {
        ctx.save();
        ctx.strokeStyle = '#e879f9';
        ctx.lineWidth = 3;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(wrist.x, wrist.y);
        ctx.lineTo(middleMcp.x, middleMcp.y);
        ctx.stroke();
        ctx.restore();
      }

      // Distancia pinza 4 - 8
      const thumbTip = points[4];
      const indexTip = points[8];
      if (thumbTip && indexTip) {
        ctx.save();
        ctx.strokeStyle = hand.metrics?.pinchActive ? '#f43f5e' : '#94a3b8';
        ctx.lineWidth = hand.metrics?.pinchActive ? 3 : 1.5;
        ctx.beginPath();
        ctx.moveTo(thumbTip.x, thumbTip.y);
        ctx.lineTo(indexTip.x, indexTip.y);
        ctx.stroke();
        ctx.restore();
      }

      // 21 landmarks anatómicos
      points.forEach((pt, idx) => {
        const isTip = idx === 4 || idx === 8 || idx === 12 || idx === 16 || idx === 20;
        const isWrist = idx === 0;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, isWrist ? 6 : isTip ? 5 : 3.5, 0, Math.PI * 2);
        ctx.fillStyle = isWrist ? '#ffffff' : isTip ? accentColor : primaryColor;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#020617';
        ctx.stroke();
      });

      // Etiqueta de mano (sin mezclar confianza de lateralidad con score heurístico)
      if (wrist) {
        const sideLabel = isLeft ? 'IZQUIERDA (Tracción)' : 'DERECHA (Mecanismos)';
        const gestureLabel = `${sideLabel} · ${hand.symbol}`;
        const boxX = Math.max(8, Math.min(width - 230, wrist.x - 90));
        const boxY = Math.min(height - 34, Math.max(24, wrist.y + 24));

        ctx.font = '600 12px system-ui, -apple-system, sans-serif';
        const textWidth = ctx.measureText(gestureLabel).width;
        ctx.fillStyle = 'rgba(2, 6, 23, 0.82)';
        ctx.fillRect(boxX - 6, boxY - 14, textWidth + 14, 22);
        ctx.strokeStyle = primaryColor;
        ctx.lineWidth = 1;
        ctx.strokeRect(boxX - 6, boxY - 14, textWidth + 14, 22);
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(gestureLabel, boxX, boxY + 1);
      }
    }
  }

  resetTrackingState() {
    this.lastVideoTime = -1;
    this.lastInferenceAtMs = 0;
  }

  close() {
    this.resetTrackingState();
    if (this.landmarker) {
      try {
        this.landmarker.close();
      } catch {
        // Ignorar si ya fue liberado
      }
      this.landmarker = null;
    }
    this.initPromise = null;
    this.delegateUsed = null;
  }
}
