/**
 * Sincronizador del Gemelo Digital con REST y WSS (Práctica 5.4).
 * - DEMO (predeterminado): ejecución local sin tráfico físico hacia AWS.
 * - REAL: desarmado por defecto; requiere autorización explícita + API + WSS.
 * - El gemelo REAL se actualiza únicamente por eventos WSS válidos, nunca por clic ni HTTP solo.
 * - Filtra vehículo y tipo, correlaciona ID/secuencia/hora, descarta duplicados y obsoletos.
 * - Distingue aceptación HTTP, ejecución reportada en servidor y pose estimada (sin sensores físicos).
 * - Al reconectar solicita estado disponible y marca pose desconocida/estimada sin reproducir órdenes antiguas.
 */

const VALID_WS_EVENTS = new Set([
  'ESTADO_INICIAL',
  'MOVIMIENTO_INDIVIDUAL',
  'DEMO_INICIO',
  'DEMO_MOVIMIENTO',
  'DEMO_FIN',
  'DEMO_CANCELADA',
  'DEMO_ERROR',
]);

export const DEFAULT_LOCAL_DEMO_SEQUENCE = Object.freeze([
  { orden: 1, codigo: 1, comando: 'AVANZAR', duracion_ms: 1400, pausa_ms: 250 },
  { orden: 2, codigo: 3, comando: 'GIRAR_IZQUIERDA', duracion_ms: 900, pausa_ms: 250 },
  { orden: 3, codigo: 5, comando: 'SUBIR_BRAZO', duracion_ms: 1100, pausa_ms: 250 },
  { orden: 4, codigo: 7, comando: 'ABRIR_PALA', duracion_ms: 900, pausa_ms: 200 },
  { orden: 5, codigo: 8, comando: 'CERRAR_PALA', duracion_ms: 900, pausa_ms: 200 },
  { orden: 6, codigo: 6, comando: 'BAJAR_BRAZO', duracion_ms: 1100, pausa_ms: 250 },
  { orden: 7, codigo: 2, comando: 'RETROCEDER', duracion_ms: 1400, pausa_ms: 250 },
  { orden: 8, codigo: 9, comando: 'DETENER', duracion_ms: 400, pausa_ms: 0 },
]);

export class TwinSyncManager {
  constructor({
    vehicleId = 1,
    motionController,
    apiClient = null,
    onStatusUpdate = null,
    onLog = null,
  }) {
    this.vehicleId = Number(vehicleId);
    this.motion = motionController;
    this.apiClient = apiClient;
    this.onStatusUpdate = onStatusUpdate;
    this.onLog = onLog;

    this.mode = 'DEMO'; // 'DEMO' | 'REAL'
    this.realArmed = false;

    this.health = {
      apiAvailable: false,
      wsConnected: false,
      rdsStatus: 'No disponible',
    };

    this.stopEpoch = 0;
    this.lastCommandLabel = 'DETENER (9)';
    this.httpTrace = 'Sin envíos aún (Modo DEMO local)';
    this.wssTrace = 'Sin eventos aún';
    this.poseLabel = 'Pose estimada (simulación local DEMO)';
    this.poseReliability = 'ESTIMATED_LOCAL'; // ESTIMATED_LOCAL | ESTIMATED_WSS | UNKNOWN_NO_TELEMETRY
    this.telemetrySource = 'Sin sensores físicos (pose estimada)';
    this.lastWsLatencyMs = null;
    this.pendingRenderStartMs = null;

    this.seenEventKeys = [];
    this.seenEventSet = new Set();
    this.lastAppliedTimestampMs = 0;

    this.localDemoRunning = false;
    this.localDemoTimers = [];
  }

  setVehicleId(vehicleId) {
    const id = Number(vehicleId);
    if (Number.isInteger(id) && id >= 1) {
      this.vehicleId = id;
      this.seenEventKeys = [];
      this.seenEventSet.clear();
      this.lastAppliedTimestampMs = 0;
    }
  }

  _syncRdsStatus() {
    this.health.rdsStatus =
      this.health.apiAvailable && this.health.wsConnected ? 'Disponible' : 'No disponible';
  }

  updateHealth(partial = {}) {
    this.health = { ...this.health, ...partial };
    this._syncRdsStatus();
    this._emitStatus();
  }

  getSnapshot() {
    return {
      vehicleId: this.vehicleId,
      mode: this.mode,
      realArmed: this.realArmed,
      health: { ...this.health },
      lastCommandLabel: this.lastCommandLabel,
      httpTrace: this.httpTrace,
      wssTrace: this.wssTrace,
      poseLabel: this.poseLabel,
      poseReliability: this.poseReliability,
      telemetrySource: this.telemetrySource,
      lastWsLatencyMs: this.lastWsLatencyMs,
      localDemoRunning: this.localDemoRunning,
    };
  }

  setMode(nextMode) {
    const normalized = nextMode === 'REAL' ? 'REAL' : 'DEMO';
    if (this.mode === normalized) return this.mode;

    this.cancelLocalDemo();
    this.motion.applyCommand({ codigo: 9, source: 'MODE_SWITCH' });

    if (this.mode === 'REAL' && normalized === 'DEMO' && this.realArmed) {
      this._sendStopRestBestEffort('Cambio REAL -> DEMO');
    }

    this.mode = normalized;
    this.realArmed = false;

    if (normalized === 'DEMO') {
      this.poseLabel = 'Pose estimada (simulación local DEMO)';
      this.poseReliability = 'ESTIMATED_LOCAL';
      this.httpTrace = 'Modo DEMO: sin tráfico físico hacia AWS';
    } else {
      this.poseLabel = 'Pose desconocida (REAL desarmado, esperando habilitación y WSS)';
      this.poseReliability = 'UNKNOWN_NO_TELEMETRY';
      this.httpTrace = 'Modo REAL desarmado por defecto';
    }

    this._emitLog('INFO', `Modo cambiado a ${normalized}.`);
    this._emitStatus();
    return this.mode;
  }

  armReal() {
    if (this.mode !== 'REAL') {
      return { ok: false, reason: 'Cambia primero a modo REAL para armar envío físico.' };
    }
    if (!this.health.apiAvailable || !this.health.wsConnected) {
      this.realArmed = false;
      const reason = 'REAL bloqueado: API AWS y WSS deben estar disponibles y verificados.';
      this._emitLog('ERROR', reason);
      this._emitStatus();
      return { ok: false, reason };
    }
    this.realArmed = true;
    this.poseLabel = 'REAL armado · Pose estimada (actualización por eventos WSS válidos)';
    this.poseReliability = 'ESTIMATED_WSS';
    this._emitLog('WARN', 'Modo REAL ARMADO explícitamente. Los eventos WSS válidos moverán el gemelo.');
    this._emitStatus();
    return { ok: true };
  }

  disarmReal(reason = 'Desarme manual') {
    this.realArmed = false;
    this.motion.applyCommand({ codigo: 9, source: 'DISARM' });
    this.poseLabel = `REAL desarmado (${reason})`;
    this.poseReliability = 'UNKNOWN_NO_TELEMETRY';
    this._emitLog('WARN', `REAL desarmado: ${reason}`);
    this._emitStatus();
  }

  /**
   * Despacha un comando desde la fuente activa autorizada.
   * - En DEMO: anima localmente sin peticiones HTTP de movimiento.
   * - En REAL: valida armado y envía POST REST; NO anima hasta recibir evento WSS válido.
   */
  async dispatchCommand({
    codigo,
    nombre = '',
    durationMs = null,
    continuous = false,
    origin = 'GEMELO_CONTROL',
    nowMs = performance.now(),
  }) {
    const numCode = Number(codigo);
    if (!Number.isInteger(numCode) || numCode < 1 || numCode > 12) {
      return { ok: false, reason: `Código inválido: ${codigo}` };
    }

    if (numCode === 9) {
      return this.emergencyStop(`STOP desde ${origin}`);
    }

    if (this.mode === 'DEMO') {
      this.cancelLocalDemo();
      const applied = this.motion.applyCommand({
        codigo: numCode,
        nombre,
        durationMs,
        continuous,
        source: `DEMO:${origin}`,
        nowMs,
      });
      if (!applied.ok) return applied;
      this.lastCommandLabel = `${applied.nombre} (${numCode}) · DEMO`;
      this.poseLabel = 'Pose estimada (simulación local DEMO)';
      this.poseReliability = 'ESTIMATED_LOCAL';
      this.httpTrace = `DEMO local: ${applied.nombre} (${numCode}) — sin petición física`;
      this._emitStatus();
      return { ok: true, mode: 'DEMO', applied };
    }

    // Modo REAL
    if (!this.realArmed) {
      const reason = 'Modo REAL está DESARMADO. Activa autorización explícita antes de enviar.';
      this._emitLog('WARN', reason);
      return { ok: false, reason };
    }
    if (!this.health.apiAvailable || !this.health.wsConnected) {
      this.disarmReal('Pérdida de API/WSS durante despacho');
      return { ok: false, reason: 'API AWS o WSS no disponibles.' };
    }
    if (!this.apiClient) {
      return { ok: false, reason: 'ApiClient no configurado.' };
    }

    const epochAtSend = this.stopEpoch;
    this.httpTrace = `Enviando REST POST codigo=${numCode} (${origin})...`;
    this._emitStatus();

    const res = await this.apiClient.sendMovement({
      codigo: numCode,
      vehicleId: this.vehicleId,
      origin,
    });

    if (epochAtSend !== this.stopEpoch) {
      this._emitLog('WARN', `Respuesta HTTP tardía descartada tras STOP (código ${numCode}).`);
      return { ok: false, staleAfterStop: true };
    }

    if (!res.ok) {
      this.httpTrace = `Error HTTP ${res.status}: ${res.error}`;
      this._emitLog('ERROR', this.httpTrace);
      this._emitStatus();
      return { ok: false, reason: res.error, status: res.status };
    }

    // Aceptación HTTP != Ejecución física; NO animamos el gemelo REAL aquí.
    const cmdText = res.data?.comando || nombre || `CMD_${numCode}`;
    this.httpTrace = `Aceptado HTTP ${res.status}: ${cmdText} (${numCode}) · esperando evento WSS`;
    this.lastCommandLabel = `${cmdText} (${numCode}) · HTTP aceptado`;
    this._emitLog('INFO', `REST aceptado (${cmdText}); esperando difusión WSS para actualizar gemelo REAL.`);
    this._emitStatus();
    return { ok: true, mode: 'REAL', acceptedHttp: true, data: res.data };
  }

  /**
   * Parada prioritaria inmediata: detiene animación, cancela DEMO local,
   * invalida respuestas tardías y solicita parada física si hay conectividad.
   */
  async emergencyStop(reason = 'STOP prioritario') {
    this.stopEpoch += 1;
    this.cancelLocalDemo();
    this.motion.applyCommand({ codigo: 9, source: 'EMERGENCY_STOP' });
    this.lastCommandLabel = 'DETENER (9) · PRIORITARIO';

    if (this.mode === 'DEMO') {
      this.httpTrace = `STOP local (${reason}) — sin envío físico`;
      this._emitLog('WARN', `STOP prioritario ejecutado en DEMO: ${reason}`);
      this._emitStatus();
      return { ok: true, mode: 'DEMO', stopSent: false };
    }

    const res = await this._sendStopRestBestEffort(reason);
    if (!res.ok) {
      this.httpTrace = `STOP local ejecutado · ADVERTENCIA: parada física NO confirmada (${res.error})`;
      this._emitLog('ERROR', this.httpTrace);
      this._emitStatus();
      return { ok: false, mode: 'REAL', stopSent: false, warning: res.error };
    }

    this.httpTrace = `STOP aceptado por REST (${reason})`;
    this._emitLog('WARN', `STOP enviado a AWS (${reason}).`);
    this._emitStatus();
    return { ok: true, mode: 'REAL', stopSent: true };
  }

  async _sendStopRestBestEffort(reason) {
    if (!this.apiClient || !this.health.apiAvailable) {
      return { ok: false, error: 'Sin conectividad REST hacia AWS' };
    }
    return this.apiClient.sendMovement({
      codigo: 9,
      vehicleId: this.vehicleId,
      origin: 'STOP_PRIORITARIO',
    });
  }

  /**
   * Procesa un evento JSON recibido desde WSS /ws/{id_vehiculo}.
   * Valida vehículo, tipo, duplicados y orden temporal.
   */
  handleWsEvent(payload, receivedAtMs = performance.now()) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { accepted: false, reason: 'Payload no objeto' };
    }

    if (payload.id_vehiculo !== undefined && Number(payload.id_vehiculo) !== this.vehicleId) {
      return { accepted: false, reason: 'Evento de otro vehículo filtrado' };
    }

    const eventType = String(payload.evento || '').trim();
    if (!VALID_WS_EVENTS.has(eventType)) {
      return { accepted: false, reason: `Tipo de evento no soportado: ${eventType}` };
    }

    const dedupKey = [
      eventType,
      payload.id_vehiculo ?? '',
      payload.id_comando ?? '',
      payload.codigo ?? '',
      payload.id_demo ?? '',
      payload.paso_actual ?? '',
      payload.orden ?? '',
      payload.timestamp ?? '',
      payload.fecha_actualizacion ?? '',
    ].join('|');

    if (this.seenEventSet.has(dedupKey)) {
      this._emitLog('WARN', `Evento WSS duplicado ignorado (${eventType}).`);
      return { accepted: false, reason: 'Evento duplicado' };
    }

    const parsedTs = payload.timestamp ? Date.parse(payload.timestamp) : NaN;
    const isPriorityStop =
      Number(payload.codigo) === 9 || eventType === 'DEMO_CANCELADA' || eventType === 'DEMO_FIN';
    if (
      Number.isFinite(parsedTs) &&
      this.lastAppliedTimestampMs > 0 &&
      parsedTs < this.lastAppliedTimestampMs - 50 &&
      !isPriorityStop &&
      eventType !== 'ESTADO_INICIAL'
    ) {
      this._emitLog('WARN', `Evento WSS obsoleto ignorado (${eventType}, ${payload.timestamp}).`);
      return { accepted: false, reason: 'Evento obsoleto' };
    }

    this._recordSeenKey(dedupKey);
    if (Number.isFinite(parsedTs) && eventType !== 'ESTADO_INICIAL') {
      this.lastAppliedTimestampMs = Math.max(this.lastAppliedTimestampMs, parsedTs);
    }

    // Snapshot inicial: nunca reproducir ni animar como orden nueva
    if (eventType === 'ESTADO_INICIAL') {
      const lastCmd = payload.comando || (payload.codigo != null ? `CMD ${payload.codigo}` : 'SIN_ESTADO');
      this.wssTrace = `ESTADO_INICIAL: ${lastCmd} (sin replay)`;
      if (this.mode === 'REAL') {
        this.poseLabel = 'Pose desconocida al conectar (sin telemetría física; sin replay)';
        this.poseReliability = 'UNKNOWN_NO_TELEMETRY';
      }
      this._emitStatus();
      return { accepted: true, semantics: 'SNAPSHOT_INICIAL', animated: false };
    }

    if (eventType === 'DEMO_INICIO') {
      this.wssTrace = `DEMO_INICIO: ${payload.demo || payload.id_demo} (${payload.total_movimientos || '?'} pasos)`;
      this._emitStatus();
      return { accepted: true, semantics: 'DEMO_INICIO', animated: false };
    }

    if (eventType === 'DEMO_FIN' || eventType === 'DEMO_CANCELADA' || eventType === 'DEMO_ERROR') {
      this.wssTrace = `${eventType}: ${payload.demo || payload.motivo || payload.error || 'Fin'}`;
      if (this.mode === 'REAL') {
        this.pendingRenderStartMs = receivedAtMs;
        this.motion.applyCommand({ codigo: 9, source: `WSS:${eventType}`, nowMs: receivedAtMs });
        this.lastCommandLabel = `DETENER (9) · ${eventType}`;
      }
      this._emitStatus();
      return { accepted: true, semantics: eventType, animated: this.mode === 'REAL' };
    }

    // MOVIMIENTO_INDIVIDUAL o DEMO_MOVIMIENTO
    const codigo = Number(payload.codigo);
    const cmdName = payload.comando || `CMD_${codigo}`;
    const origin = payload.origen || (eventType === 'DEMO_MOVIMIENTO' ? 'DEMO_AWS' : 'WSS');
    const semantics =
      eventType === 'DEMO_MOVIMIENTO' ? 'EJECUCION_REPORTADA_DEMO' : 'EJECUCION_REPORTADA_SERVIDOR';

    this.wssTrace = `${eventType}: ${cmdName} (${codigo}) · origen=${origin}`;

    if (this.mode === 'DEMO') {
      // En modo DEMO el gemelo permanece aislado de eventos remotos para no mezclar simulaciones
      this._emitLog('INFO', `WSS recibido en segundo plano (${cmdName}); gemelo en modo DEMO aislado.`);
      this._emitStatus();
      return { accepted: true, semantics, animated: false };
    }

    // En modo REAL, el gemelo se anima exclusivamente desde el evento WSS válido
    this.pendingRenderStartMs = receivedAtMs;
    const durationMs =
      eventType === 'DEMO_MOVIMIENTO' && Number.isFinite(Number(payload.duracion_ms))
        ? Number(payload.duracion_ms)
        : null;

    const applied = this.motion.applyCommand({
      codigo,
      nombre: cmdName,
      durationMs,
      source: `WSS:${eventType}`,
      nowMs: receivedAtMs,
    });

    if (!applied.ok) {
      this._emitLog('WARN', `Evento WSS con código fuera de catálogo ignorado: ${codigo}`);
      return { accepted: false, reason: 'Código fuera de catálogo' };
    }

    this.lastCommandLabel = `${cmdName} (${codigo}) · WSS`;
    this.poseLabel = `Pose estimada (sin sensores) · último evento ${eventType}`;
    this.poseReliability = 'ESTIMATED_WSS';
    this._emitStatus();
    return { accepted: true, semantics, animated: true };
  }

  /**
   * Llamado por el bucle requestAnimationFrame inmediatamente tras renderizar el frame.
   */
  markFrameRendered(renderedAtMs = performance.now()) {
    if (this.pendingRenderStartMs !== null) {
      this.lastWsLatencyMs = Math.max(0, Number((renderedAtMs - this.pendingRenderStartMs).toFixed(2)));
      this.pendingRenderStartMs = null;
      this._emitStatus();
    }
  }

  handleWsDisconnect(reason = 'Conexión WSS perdida') {
    this.health.wsConnected = false;
    this._syncRdsStatus();
    this.motion.applyCommand({ codigo: 9, source: 'WSS_DISCONNECT' });
    if (this.mode === 'REAL') {
      this.realArmed = false;
      this.poseLabel = `Desarmado por caída WSS (${reason}) · requiere rearme manual`;
      this.poseReliability = 'UNKNOWN_NO_TELEMETRY';
    }
    this._emitLog('ERROR', `WSS desconectado: ${reason}. Movimiento detenido y sistema desarmado.`);
    this._emitStatus();
  }

  async handleWsReconnect() {
    this.health.wsConnected = true;
    this._syncRdsStatus();
    if (this.mode === 'REAL') {
      this.poseLabel = 'Reconectado WSS · Pose desconocida sin telemetría (sin replay)';
      this.poseReliability = 'UNKNOWN_NO_TELEMETRY';
    }
    if (this.apiClient) {
      const estado = await this.apiClient.fetchEstado(this.vehicleId);
      if (estado.ok && estado.data) {
        const srvCmd = estado.data.comando || 'SIN_ESTADO';
        this.wssTrace = `Reconciliación REST: último en RDS=${srvCmd} (sin replay)`;
      }
    }
    this._emitStatus();
  }

  /**
   * Ejecuta una secuencia DEMO localmente en el simulador (sin enviar tráfico a AWS).
   */
  startLocalDemoSequence(sequence = DEFAULT_LOCAL_DEMO_SEQUENCE) {
    if (this.mode !== 'DEMO') {
      this._emitLog('WARN', 'La rutina DEMO local solo está permitida en modo DEMO.');
      return false;
    }
    this.cancelLocalDemo();
    this.localDemoRunning = true;
    this._emitLog('INFO', 'Iniciando secuencia DEMO local en gemelo 3D (sin tráfico físico).');
    this._emitStatus();

    let offsetMs = 0;
    for (const step of sequence) {
      const startTimer = setTimeout(() => {
        if (!this.localDemoRunning || this.mode !== 'DEMO') return;
        this.motion.applyCommand({
          codigo: step.codigo,
          nombre: step.comando,
          durationMs: step.duracion_ms,
          source: 'DEMO_LOCAL_SEQ',
          nowMs: performance.now(),
        });
        this.lastCommandLabel = `${step.comando} (${step.codigo}) · DEMO #${step.orden}`;
        this.httpTrace = `DEMO secuencia paso ${step.orden}/${sequence.length} (local)`;
        this._emitStatus();
      }, offsetMs);
      this.localDemoTimers.push(startTimer);
      offsetMs += Number(step.duracion_ms || 800) + Number(step.pausa_ms || 0);
    }

    const endTimer = setTimeout(() => {
      this.localDemoRunning = false;
      this.motion.applyCommand({ codigo: 9, source: 'DEMO_LOCAL_FIN' });
      this.lastCommandLabel = 'DEMO local finalizada · DETENER (9)';
      this._emitLog('INFO', 'Secuencia DEMO local finalizada.');
      this._emitStatus();
    }, offsetMs + 50);
    this.localDemoTimers.push(endTimer);
    return true;
  }

  cancelLocalDemo() {
    for (const timer of this.localDemoTimers) {
      clearTimeout(timer);
    }
    this.localDemoTimers = [];
    if (this.localDemoRunning) {
      this.localDemoRunning = false;
      this.motion.applyCommand({ codigo: 9, source: 'DEMO_LOCAL_CANCEL' });
      this._emitStatus();
    }
  }

  _recordSeenKey(key) {
    this.seenEventSet.add(key);
    this.seenEventKeys.push(key);
    if (this.seenEventKeys.length > 100) {
      const oldest = this.seenEventKeys.shift();
      this.seenEventSet.delete(oldest);
    }
  }

  _emitStatus() {
    if (typeof this.onStatusUpdate === 'function') {
      this.onStatusUpdate(this.getSnapshot());
    }
  }

  _emitLog(level, message) {
    if (typeof this.onLog === 'function') {
      this.onLog(level, message);
    }
  }
}
