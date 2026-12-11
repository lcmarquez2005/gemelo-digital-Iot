/**
 * Árbitro centralizado de las 4 modalidades de entrada en CONTROL + Gemelo Digital:
 * - MANUAL (Joystick táctil, cruceta, teclado)
 * - CV (Visión por computadora MediaPipe 21 landmarks)
 * - SENSORES (Giroscopio y acelerómetro móvil)
 * - VOZ_IA (Voz / texto en español con confirmación explícita)
 *
 * Garantiza:
 * 1. Solo UNA fuente activa a la vez (exclusión mutua estricta).
 * 2. Emisión inmediata de DETENER (código 9) y desactivación limpia al cambiar de fuente.
 * 3. Confirmación explícita obligatoria para propuestas de VOZ_IA (excepto DETENER directo).
 */

export const CONTROL_SOURCES = Object.freeze({
  MANUAL: 'MANUAL',
  CV: 'CV',
  SENSORES: 'SENSORES',
  VOZ_IA: 'VOZ_IA',
});

const SOURCE_ORIGIN_TAGS = Object.freeze({
  MANUAL: 'CONTROL_MANUAL',
  CV: 'CONTROL_CV',
  SENSORES: 'CONTROL_SENSORES',
  VOZ_IA: 'CONTROL_VOZ_IA',
});

export class ControlArbiter {
  constructor({
    initialSource = CONTROL_SOURCES.MANUAL,
    onDispatchCommand = null,
    onSourceDeactivate = null,
    onSourceActivate = null,
    onStateChange = null,
    onLog = null,
  } = {}) {
    this.activeSource = Object.values(CONTROL_SOURCES).includes(initialSource)
      ? initialSource
      : CONTROL_SOURCES.MANUAL;
    this.onDispatchCommand = onDispatchCommand;
    this.onSourceDeactivate = onSourceDeactivate;
    this.onSourceActivate = onSourceActivate;
    this.onStateChange = onStateChange;
    this.onLog = onLog;

    this.pendingVoiceProposal = null;
  }

  getSnapshot() {
    return {
      activeSource: this.activeSource,
      pendingVoiceProposal: this.pendingVoiceProposal ? { ...this.pendingVoiceProposal } : null,
    };
  }

  async setActiveSource(nextSource) {
    if (!Object.values(CONTROL_SOURCES).includes(nextSource)) {
      throw new Error(`Fuente de control desconocida: ${nextSource}`);
    }
    if (nextSource === this.activeSource) {
      return this.activeSource;
    }

    const prevSource = this.activeSource;
    this.pendingVoiceProposal = null;

    if (typeof this.onSourceDeactivate === 'function') {
      await this.onSourceDeactivate(prevSource);
    }

    // Seguridad obligatoria: emitir DETENER al cambiar de modalidad
    if (typeof this.onDispatchCommand === 'function') {
      await this.onDispatchCommand({
        codigo: 9,
        nombre: 'DETENER',
        origin: 'CAMBIO_FUENTE',
      });
    }

    this.activeSource = nextSource;

    if (typeof this.onSourceActivate === 'function') {
      await this.onSourceActivate(nextSource);
    }

    this._emitLog('INFO', `Modalidad cambiada: ${prevSource} → ${nextSource} (STOP emitido).`);
    this._emitState();
    return this.activeSource;
  }

  /**
   * Recibe una orden proveniente de una fuente; bloquea fuentes inactivas salvo STOP prioritario.
   */
  async submitFromSource(source, { codigo, nombre = '', durationMs = null, continuous = false } = {}) {
    const code = Number(codigo);
    if (code === 9) {
      this.pendingVoiceProposal = null;
      this._emitState();
      if (typeof this.onDispatchCommand === 'function') {
        return this.onDispatchCommand({
          codigo: 9,
          nombre: 'DETENER',
          origin: `${SOURCE_ORIGIN_TAGS[source] || 'STOP'}_PRIORITARIO`,
        });
      }
      return { ok: true };
    }

    if (source !== this.activeSource) {
      this._emitLog('WARN', `Comando ${codigo} ignorado porque la fuente activa es ${this.activeSource}, no ${source}.`);
      return { ok: false, blockedByArbiter: true, activeSource: this.activeSource };
    }

    // VOZ_IA nunca ejecuta movimientos directamente sin confirmación explícita
    if (source === CONTROL_SOURCES.VOZ_IA) {
      this._emitLog('WARN', 'VOZ_IA requiere stageVoiceProposal + confirmVoiceProposal antes de ejecutar.');
      return { ok: false, requiresConfirmation: true };
    }

    if (typeof this.onDispatchCommand === 'function') {
      return this.onDispatchCommand({
        codigo: code,
        nombre,
        durationMs,
        continuous,
        origin: SOURCE_ORIGIN_TAGS[source] || source,
      });
    }
    return { ok: true };
  }

  stageVoiceProposal(proposal) {
    if (!proposal || !proposal.valido || !Number.isInteger(Number(proposal.codigo_numerico))) {
      this.pendingVoiceProposal = null;
      this._emitState();
      return { ok: false, reason: proposal?.razon || 'Propuesta IA inválida o rechazada' };
    }
    this.pendingVoiceProposal = {
      transcripcion: String(proposal.transcripcion || '').trim(),
      codigo: String(proposal.codigo || '').trim().toUpperCase(),
      codigo_numerico: Number(proposal.codigo_numerico),
      duracion_ms: Number(proposal.duracion_ms || 800),
      razon: String(proposal.razon || ''),
      proveedor: String(proposal.proveedor || ''),
      latencia_ms: Number(proposal.latencia_ms || 0),
    };
    this._emitState();
    return { ok: true, proposal: { ...this.pendingVoiceProposal } };
  }

  discardVoiceProposal() {
    this.pendingVoiceProposal = null;
    this._emitState();
  }

  async confirmVoiceProposal() {
    if (this.activeSource !== CONTROL_SOURCES.VOZ_IA) {
      return { ok: false, reason: 'Cambia la modalidad activa a VOZ_IA para confirmar.' };
    }
    if (!this.pendingVoiceProposal) {
      return { ok: false, reason: 'No hay propuesta de voz pendiente por confirmar.' };
    }
    const proposal = this.pendingVoiceProposal;
    this.pendingVoiceProposal = null;
    this._emitState();

    if (typeof this.onDispatchCommand === 'function') {
      return this.onDispatchCommand({
        codigo: proposal.codigo_numerico,
        nombre: proposal.codigo,
        durationMs: proposal.duracion_ms,
        origin: SOURCE_ORIGIN_TAGS.VOZ_IA,
      });
    }
    return { ok: true, proposal };
  }

  _emitState() {
    if (typeof this.onStateChange === 'function') {
      this.onStateChange(this.getSnapshot());
    }
  }

  _emitLog(level, message) {
    if (typeof this.onLog === 'function') {
      this.onLog(level, message);
    }
  }
}
