/**
 * Módulo de captura de cámara web mediante MediaDevices API.
 * No graba ni transmite imágenes hacia la nube; solo alimenta el procesamiento local.
 */

export class CameraManager {
  constructor() {
    this.stream = null;
    this.videoEl = null;
  }

  /**
   * Verifica soporte de navegador y contexto seguro (HTTPS o localhost).
   */
  static checkSupport() {
    const isSecure = typeof window !== 'undefined' ? window.isSecureContext : false;
    const hasMedia = Boolean(
      typeof navigator !== 'undefined' &&
        navigator.mediaDevices &&
        typeof navigator.mediaDevices.getUserMedia === 'function'
    );
    return {
      supported: isSecure && hasMedia,
      isSecureContext: isSecure,
      hasMediaDevices: hasMedia,
    };
  }

  /**
   * Solicita permiso explícito de video (sin audio) y vincula el stream al elemento <video>.
   */
  async start(videoEl) {
    const support = CameraManager.checkSupport();
    if (!support.isSecureContext) {
      throw new Error('La cámara requiere contexto seguro (HTTPS o localhost).');
    }
    if (!support.hasMediaDevices) {
      throw new Error('Este navegador no soporta navigator.mediaDevices.getUserMedia.');
    }
    if (!videoEl) {
      throw new Error('Elemento de video no disponible.');
    }

    this.stop();

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 960 },
          height: { ideal: 540 },
        },
        audio: false,
      });
    } catch (primaryErr) {
      // Fallback estándar requerido si las restricciones ideales no aplican
      if (primaryErr.name === 'OverconstrainedError') {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      } else {
        throw new Error(CameraManager.formatError(primaryErr));
      }
    }

    this.stream = stream;
    this.videoEl = videoEl;
    videoEl.srcObject = stream;
    videoEl.playsInline = true;
    videoEl.muted = true;

    await new Promise((resolve, reject) => {
      const onLoaded = () => {
        cleanup();
        resolve();
      };
      const onErr = () => {
        cleanup();
        reject(new Error('No se pudieron cargar los metadatos del flujo de video.'));
      };
      const cleanup = () => {
        videoEl.removeEventListener('loadedmetadata', onLoaded);
        videoEl.removeEventListener('error', onErr);
      };
      if (videoEl.readyState >= 1 && videoEl.videoWidth > 0) {
        cleanup();
        resolve();
        return;
      }
      videoEl.addEventListener('loadedmetadata', onLoaded);
      videoEl.addEventListener('error', onErr);
    });

    await videoEl.play();

    const track = stream.getVideoTracks()[0];
    return {
      width: videoEl.videoWidth,
      height: videoEl.videoHeight,
      label: track ? track.label : 'Cámara web',
    };
  }

  /**
   * Libera todas las pistas de hardware de cámara y desvincula el elemento <video>.
   */
  stop() {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignorar fallos al liberar track ya detenido
        }
      }
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.pause?.();
      this.videoEl.srcObject = null;
      this.videoEl = null;
    }
  }

  isActive() {
    return Boolean(
      this.stream &&
        this.stream.getVideoTracks().some((track) => track.readyState === 'live')
    );
  }

  static formatError(err) {
    if (!err) return 'Error desconocido al acceder a la cámara.';
    switch (err.name) {
      case 'NotAllowedError':
      case 'PermissionDeniedError':
        return 'Permiso de cámara denegado. Autoriza el acceso en el navegador.';
      case 'NotFoundError':
      case 'DevicesNotFoundError':
        return 'No se detectó ninguna cámara conectada en el dispositivo.';
      case 'NotReadableError':
      case 'TrackStartError':
        return 'La cámara está siendo utilizada por otra aplicación.';
      default:
        return err.message || 'No fue posible iniciar la cámara.';
    }
  }
}
