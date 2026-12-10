/**
 * Módulo de captura de audio y análisis de onda (sin dependencias del DOM).
 * Cumple límites estrictos: <= 8 s, <= 2 MB, liberación garantizada de pistas.
 */

import { AUDIO_LIMITS } from './config.js';

export class AudioManager {
  constructor({
    maxDurationMs = AUDIO_LIMITS.maxDurationMs,
    maxBytes = AUDIO_LIMITS.maxBytes,
    onProgress = null,
    onAutoStop = null,
    onWaveform = null,
  } = {}) {
    this.maxDurationMs = maxDurationMs;
    this.maxBytes = maxBytes;
    this.onProgress = onProgress;
    this.onAutoStop = onAutoStop;
    this.onWaveform = onWaveform;

    this.stream = null;
    this.recorder = null;
    this.chunks = [];
    this.mimeType = '';
    this.startTime = 0;
    this.maxTimer = null;
    this.progressTimer = null;
    this.rafId = null;
    this.audioContext = null;
    this.analyser = null;
    this.isRecording = false;
    this.cancelled = false;
  }

  static isSupported() {
    return Boolean(
      typeof navigator !== 'undefined' &&
        navigator.mediaDevices &&
        typeof navigator.mediaDevices.getUserMedia === 'function' &&
        typeof MediaRecorder !== 'undefined',
    );
  }

  static selectSupportedMimeType() {
    if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
      return '';
    }
    for (const mime of AUDIO_LIMITS.preferredMimeTypes) {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    }
    return '';
  }

  async startRecording() {
    if (this.isRecording) return;
    if (!AudioManager.isSupported()) {
      throw new Error('Este navegador o contexto no soporta captura de micrófono (requiere HTTPS o localhost).');
    }

    this.cancelled = false;
    this.chunks = [];
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    const chosenMime = AudioManager.selectSupportedMimeType();
    this.recorder = chosenMime
      ? new MediaRecorder(this.stream, { mimeType: chosenMime })
      : new MediaRecorder(this.stream);
    this.mimeType = this.recorder.mimeType || chosenMime || 'audio/webm';

    this.recorder.addEventListener('dataavailable', (event) => {
      if (event.data && event.data.size > 0) {
        this.chunks.push(event.data);
      }
    });

    this._setupAnalyser();
    this.startTime = performance.now();
    this.isRecording = true;
    this.recorder.start(200);

    this.progressTimer = setInterval(() => {
      const elapsed = Math.min(this.maxDurationMs, performance.now() - this.startTime);
      if (typeof this.onProgress === 'function') {
        this.onProgress(elapsed / 1000);
      }
    }, 100);

    this.maxTimer = setTimeout(() => {
      if (this.isRecording && typeof this.onAutoStop === 'function') {
        this.onAutoStop();
      }
    }, this.maxDurationMs);
  }

  stopRecording() {
    return new Promise((resolve, reject) => {
      if (!this.recorder || !this.isRecording) {
        this._cleanup();
        reject(new Error('No hay grabación activa.'));
        return;
      }

      const elapsedS = Math.min(this.maxDurationMs / 1000, (performance.now() - this.startTime) / 1000);
      const recorder = this.recorder;

      recorder.addEventListener(
        'stop',
        () => {
          const wasCancelled = this.cancelled;
          const cleanMime = (this.mimeType || 'audio/webm').split(';')[0].trim();
          const blob = new Blob(this.chunks, { type: cleanMime });
          this._cleanup();

          if (wasCancelled) {
            resolve({ cancelled: true, blob: null, durationS: 0, mimeType: cleanMime });
            return;
          }
          if (blob.size === 0) {
            reject(new Error('La grabación está vacía.'));
            return;
          }
          if (blob.size > this.maxBytes) {
            reject(new Error(`El audio excede el límite de ${Math.round(this.maxBytes / 1024)} KB.`));
            return;
          }
          resolve({ cancelled: false, blob, durationS: Number(elapsedS.toFixed(2)), mimeType: cleanMime });
        },
        { once: true },
      );

      try {
        recorder.stop();
      } catch (err) {
        this._cleanup();
        reject(err);
      }
    });
  }

  cancelRecording() {
    this.cancelled = true;
    if (this.recorder && this.isRecording) {
      try {
        this.recorder.stop();
      } catch {
        this._cleanup();
      }
    } else {
      this._cleanup();
    }
  }

  _setupAnalyser() {
    if (typeof window === 'undefined' || !this.stream) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.audioContext = new AudioCtx();
      const source = this.audioContext.createMediaStreamSource(this.stream);
      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = 256;
      source.connect(this.analyser);

      const buffer = new Uint8Array(this.analyser.frequencyBinCount);
      const tick = () => {
        if (!this.isRecording || !this.analyser) return;
        this.analyser.getByteTimeDomainData(buffer);
        if (typeof this.onWaveform === 'function') {
          this.onWaveform(buffer);
        }
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    } catch {
      // Continuar sin visualización si el navegador bloquea AudioContext.
    }
  }

  _cleanup() {
    this.isRecording = false;
    if (this.maxTimer) {
      clearTimeout(this.maxTimer);
      this.maxTimer = null;
    }
    if (this.progressTimer) {
      clearInterval(this.progressTimer);
      this.progressTimer = null;
    }
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignorar
        }
      }
      this.stream = null;
    }
    if (this.audioContext) {
      try {
        this.audioContext.close();
      } catch {
        // Ignorar
      }
      this.audioContext = null;
      this.analyser = null;
    }
    this.recorder = null;
    this.chunks = [];
  }
}
