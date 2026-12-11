/**
 * Controlador de entrada Manual (Joystick virtual táctil, Cruceta de brazo/torreta y Teclado).
 * Conserva histéresis en zona muerta y diagonales de CONTROL (4.1), con DETENER al soltar.
 */

export class ManualInputController {
  constructor({
    joystickBaseEl,
    joystickKnobEl,
    dpadButtons = [],
    onCommand,
    isEnabled = () => true,
  }) {
    this.baseEl = joystickBaseEl;
    this.knobEl = joystickKnobEl;
    this.dpadButtons = Array.from(dpadButtons);
    this.onCommand = onCommand;
    this.isEnabled = isEnabled;

    this.pointerDown = false;
    this.activePointerId = null;
    this.currentCmd = null;
    this.currentDir = null;
    this.activeDpadBtn = null;
    this.activeKeyCmd = null;

    this._bindEvents();
  }

  _bindEvents() {
    if (this.baseEl) {
      this.baseEl.addEventListener('pointerdown', (e) => {
        if (!this.isEnabled()) return;
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        e.preventDefault();
        try {
          this.baseEl.setPointerCapture(e.pointerId);
        } catch {
          // Ignorar
        }
        this.pointerDown = true;
        this.activePointerId = e.pointerId;
        this._processPointer(e.clientX, e.clientY);
      });

      this.baseEl.addEventListener('pointermove', (e) => {
        if (!this.pointerDown || e.pointerId !== this.activePointerId) return;
        this._processPointer(e.clientX, e.clientY);
      });

      const endDrag = (e) => {
        if (!this.pointerDown || e.pointerId !== this.activePointerId) return;
        try {
          if (this.baseEl.hasPointerCapture(e.pointerId)) {
            this.baseEl.releasePointerCapture(e.pointerId);
          }
        } catch {
          // Ignorar
        }
        this.resetJoystick(true);
      };

      this.baseEl.addEventListener('pointerup', endDrag);
      this.baseEl.addEventListener('pointercancel', endDrag);
    }

    for (const btn of this.dpadButtons) {
      const codigo = Number(btn.dataset.codigo);
      const nombre = String(btn.dataset.nombre || '');
      const hold = btn.dataset.hold !== 'false';

      btn.addEventListener('pointerdown', (e) => {
        if (!this.isEnabled()) return;
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        e.preventDefault();
        if (!hold) {
          this.onCommand({ codigo, nombre });
          return;
        }
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {
          // Ignorar
        }
        this.activeDpadBtn = btn;
        btn.classList.add('is-active');
        this.onCommand({ codigo, nombre, continuous: true });
      });

      const releaseBtn = (e) => {
        if (!hold || this.activeDpadBtn !== btn) return;
        try {
          if (btn.hasPointerCapture(e.pointerId)) {
            btn.releasePointerCapture(e.pointerId);
          }
        } catch {
          // Ignorar
        }
        btn.classList.remove('is-active');
        this.activeDpadBtn = null;
        this.onCommand({ codigo: 9, nombre: 'DETENER' });
      };

      btn.addEventListener('pointerup', releaseBtn);
      btn.addEventListener('pointercancel', releaseBtn);
    }

    const KEY_MAP = {
      KeyW: { codigo: 1, nombre: 'AVANZAR' },
      ArrowUp: { codigo: 1, nombre: 'AVANZAR' },
      KeyS: { codigo: 2, nombre: 'RETROCEDER' },
      ArrowDown: { codigo: 2, nombre: 'RETROCEDER' },
      KeyA: { codigo: 3, nombre: 'GIRAR_IZQUIERDA' },
      ArrowLeft: { codigo: 3, nombre: 'GIRAR_IZQUIERDA' },
      KeyD: { codigo: 4, nombre: 'GIRAR_DERECHA' },
      ArrowRight: { codigo: 4, nombre: 'GIRAR_DERECHA' },
      KeyI: { codigo: 5, nombre: 'SUBIR_BRAZO' },
      KeyK: { codigo: 6, nombre: 'BAJAR_BRAZO' },
      KeyL: { codigo: 7, nombre: 'ABRIR_PALA' },
      KeyJ: { codigo: 8, nombre: 'CERRAR_PALA' },
    };

    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.code === 'Space' || e.code === 'Escape') {
        e.preventDefault();
        this.resetJoystick(false);
        this.onCommand({ codigo: 9, nombre: 'DETENER' });
        return;
      }

      if (!this.isEnabled()) return;

      const mapped = KEY_MAP[e.code];
      if (mapped) {
        e.preventDefault();
        this.activeKeyCmd = e.code;
        this.onCommand({ ...mapped, continuous: true });
      }
    });

    window.addEventListener('keyup', (e) => {
      if (this.activeKeyCmd === e.code && this.isEnabled()) {
        this.activeKeyCmd = null;
        this.onCommand({ codigo: 9, nombre: 'DETENER' });
      }
    });

    window.addEventListener('blur', () => {
      const hadActive = this.pointerDown || this.activeDpadBtn !== null || this.activeKeyCmd !== null;
      this.resetJoystick(false);
      if (this.activeDpadBtn) {
        this.activeDpadBtn.classList.remove('is-active');
        this.activeDpadBtn = null;
      }
      this.activeKeyCmd = null;
      if (hadActive && this.isEnabled()) {
        this.onCommand({ codigo: 9, nombre: 'DETENER' });
      }
    });
  }

  _processPointer(clientX, clientY) {
    const rect = this.baseEl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = clientX - cx;
    let dy = clientY - cy;

    const maxR = rect.width * 0.34;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }

    if (this.knobEl) {
      this.knobEl.style.transform = `translate(calc(-50% + ${dx.toFixed(1)}px), calc(-50% + ${dy.toFixed(1)}px))`;
    }

    const deadzone = this.currentCmd !== null ? maxR * 0.22 : maxR * 0.28;
    let nextCmd = null;
    let nextDir = null;
    let nextName = '';

    if (dist >= deadzone) {
      const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
      const prev = this.currentDir;

      const isUp = prev === 'up' ? angle >= -140 && angle <= -40 : angle >= -135 && angle <= -45;
      const isDown = prev === 'down' ? angle >= 40 && angle <= 140 : angle >= 45 && angle <= 135;
      const isLeft =
        prev === 'left'
          ? (angle > 130 && angle <= 180) || (angle >= -180 && angle < -130)
          : (angle > 135 && angle <= 180) || (angle >= -180 && angle < -135);

      if (isUp) {
        nextCmd = 1;
        nextDir = 'up';
        nextName = 'AVANZAR';
      } else if (isDown) {
        nextCmd = 2;
        nextDir = 'down';
        nextName = 'RETROCEDER';
      } else if (isLeft) {
        nextCmd = 3;
        nextDir = 'left';
        nextName = 'GIRAR_IZQUIERDA';
      } else {
        nextCmd = 4;
        nextDir = 'right';
        nextName = 'GIRAR_DERECHA';
      }
    }

    if (nextCmd !== this.currentCmd) {
      this.currentCmd = nextCmd;
      this.currentDir = nextDir;
      if (nextCmd !== null) {
        this.onCommand({ codigo: nextCmd, nombre: nextName, continuous: true });
      } else {
        this.onCommand({ codigo: 9, nombre: 'DETENER' });
      }
    }
  }

  resetJoystick(emitStop = false) {
    this.pointerDown = false;
    this.activePointerId = null;
    this.currentDir = null;
    const hadCmd = this.currentCmd !== null;
    this.currentCmd = null;
    if (this.knobEl) {
      this.knobEl.style.transform = 'translate(-50%, -50%)';
    }
    if (emitStop && hadCmd) {
      this.onCommand({ codigo: 9, nombre: 'DETENER' });
    }
  }
}
