/**
 * Capa de presentación segura (DOM vía textContent, nunca innerHTML para datos remotos).
 */

export class TwinUi {
  constructor() {
    this.el = {
      badgeVehicle: document.getElementById('badgeVehicle'),
      badgeMode: document.getElementById('badgeMode'),
      badgeArm: document.getElementById('badgeArm'),
      badgeSource: document.getElementById('badgeSource'),
      badgeApi: document.getElementById('badgeApi'),
      badgeWss: document.getElementById('badgeWss'),
      badgeRds: document.getElementById('badgeRds'),
      badgeFps: document.getElementById('badgeFps'),
      badgeLatency: document.getElementById('badgeLatency'),
      btnModeDemo: document.getElementById('btnModeDemo'),
      btnModeReal: document.getElementById('btnModeReal'),
      toggleRealArm: document.getElementById('toggleRealArm'),
      txtSafetyBanner: document.getElementById('txtSafetyBanner'),
      btnCheckHealth: document.getElementById('btnCheckHealth'),
      btnStop: document.getElementById('btnStop'),
      twinStageWrapper: document.getElementById('twinStageWrapper'),
      twinViewport: document.getElementById('twinViewport'),
      twinLoading: document.getElementById('twinLoading'),
      hudPoseStatus: document.getElementById('hudPoseStatus'),
      hudLastCmd: document.getElementById('hudLastCmd'),
      hudTelemetry: document.getElementById('hudTelemetry'),
      txtHttpStatus: document.getElementById('txtHttpStatus'),
      txtWssEvent: document.getElementById('txtWssEvent'),
      txtTelemetrySemantics: document.getElementById('txtTelemetrySemantics'),
      btnResetCamera: document.getElementById('btnResetCamera'),
      btnResetPose: document.getElementById('btnResetPose'),
      btnExportGlb: document.getElementById('btnExportGlb'),
      btnFullscreen: document.getElementById('btnFullscreen'),
      consoleLog: document.getElementById('consoleLog'),
      btnClearConsole: document.getElementById('btnClearConsole'),
    };
  }

  hideLoading() {
    this.el.twinLoading?.classList.add('is-hidden');
  }

  showLoadingError(msg) {
    if (this.el.twinLoading) {
      this.el.twinLoading.classList.remove('is-hidden');
      this.el.twinLoading.textContent = `Error cargando visor 3D: ${msg}`;
    }
  }

  updateSyncSnapshot(snap, activeSource) {
    this.el.badgeVehicle.textContent = `Vehículo #${snap.vehicleId}`;
    this.el.badgeSource.textContent = `Fuente: ${activeSource}`;

    if (snap.mode === 'DEMO') {
      this.el.badgeMode.className = 'badge text-bg-info';
      this.el.badgeMode.textContent = 'Modo: DEMO';
      this.el.btnModeDemo.classList.add('active', 'btn-info');
      this.el.btnModeDemo.classList.remove('btn-outline-info');
      this.el.btnModeReal.classList.remove('active', 'btn-warning');
      this.el.btnModeReal.classList.add('btn-outline-warning');
      this.el.toggleRealArm.checked = false;
      this.el.toggleRealArm.disabled = true;
      this.el.badgeArm.className = 'badge text-bg-secondary';
      this.el.badgeArm.textContent = 'REAL: BLOQUEADO (DEMO)';
    } else {
      this.el.badgeMode.className = 'badge text-bg-warning';
      this.el.badgeMode.textContent = 'Modo: REAL';
      this.el.btnModeReal.classList.add('active', 'btn-warning');
      this.el.btnModeReal.classList.remove('btn-outline-warning');
      this.el.btnModeDemo.classList.remove('active', 'btn-info');
      this.el.btnModeDemo.classList.add('btn-outline-info');
      this.el.toggleRealArm.disabled = !(snap.health.apiAvailable && snap.health.wsConnected);
      this.el.toggleRealArm.checked = snap.realArmed;
      this.el.badgeArm.className = snap.realArmed ? 'badge text-bg-danger' : 'badge text-bg-secondary';
      this.el.badgeArm.textContent = snap.realArmed ? 'REAL: ARMADO' : 'REAL: DESARMADO';
    }

    this.el.badgeApi.className = snap.health.apiAvailable ? 'badge text-bg-success' : 'badge text-bg-danger';
    this.el.badgeApi.textContent = snap.health.apiAvailable ? 'API AWS: Disponible' : 'API AWS: No disponible';

    this.el.badgeWss.className = snap.health.wsConnected ? 'badge text-bg-success' : 'badge text-bg-secondary';
    this.el.badgeWss.textContent = snap.health.wsConnected ? 'WSS: Conectado' : 'WSS: Desconectado';

    const rdsOk = snap.health.rdsStatus === 'Disponible';
    this.el.badgeRds.className = rdsOk ? 'badge text-bg-success' : 'badge text-bg-danger';
    this.el.badgeRds.textContent = `RDS: ${snap.health.rdsStatus}`;

    this.el.badgeLatency.textContent =
      snap.lastWsLatencyMs !== null ? `Latencia WSS: ${snap.lastWsLatencyMs} ms` : 'Latencia WSS: -- ms';

    this.el.hudPoseStatus.textContent = snap.poseLabel;
    this.el.hudLastCmd.textContent = `Último comando: ${snap.lastCommandLabel}`;
    this.el.txtHttpStatus.textContent = snap.httpTrace;
    this.el.txtWssEvent.textContent = snap.wssTrace;
    this.el.txtTelemetrySemantics.textContent = snap.telemetrySource;
  }

  updateTelemetryHud(pose, fps) {
    const radToDeg = (r) => Math.round((r * 180) / Math.PI);
    this.el.badgeFps.textContent = `${fps} FPS`;
    this.el.hudTelemetry.textContent =
      `x: ${pose.x.toFixed(3)} m · z: ${pose.z.toFixed(3)} m · rumbo: ${radToDeg(pose.heading)}° · ` +
      `torreta: ${radToDeg(pose.turretY)}° · brazo: ${radToDeg(pose.boomX)}° · ` +
      `antebrazo: ${radToDeg(pose.stickX)}° · pala: ${radToDeg(pose.bucketX)}° · ` +
      `LED: ${pose.lightOn ? 'ON' : 'OFF'}`;
  }

  setSourceTab(activeSource) {
    document.querySelectorAll('#sourceTabs button[data-source]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.source === activeSource);
    });
    document.querySelectorAll('.source-panel').forEach((panel) => {
      panel.classList.toggle('d-none', panel.id !== `panel-${activeSource}`);
    });
  }

  log(level, message) {
    if (!this.el.consoleLog) return;
    const entry = document.createElement('div');
    entry.className = 'console-entry';
    const time = new Date().toLocaleTimeString('es-MX', { hour12: false });
    const colorClass =
      level === 'ERROR'
        ? 'text-danger'
        : level === 'WARN'
          ? 'text-warning'
          : 'text-info';

    const timeSpan = document.createElement('span');
    timeSpan.className = 'text-secondary me-1';
    timeSpan.textContent = `[${time}]`;

    const lvlSpan = document.createElement('span');
    lvlSpan.className = `${colorClass} fw-semibold me-1`;
    lvlSpan.textContent = `[${level}]`;

    const msgSpan = document.createElement('span');
    msgSpan.textContent = String(message);

    entry.append(timeSpan, lvlSpan, msgSpan);
    this.el.consoleLog.appendChild(entry);

    while (this.el.consoleLog.children.length > 150) {
      this.el.consoleLog.removeChild(this.el.consoleLog.firstChild);
    }
    this.el.consoleLog.scrollTop = this.el.consoleLog.scrollHeight;
  }

  clearConsole() {
    if (this.el.consoleLog) {
      this.el.consoleLog.textContent = '';
    }
  }
}
