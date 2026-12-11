import test from 'node:test';
import assert from 'node:assert/strict';
import { TwinMotionController } from '../js/twin-motion.js';
import { TwinSyncManager } from '../js/twin-sync.js';

function createMockApi({ ok = true } = {}) {
  const calls = [];
  return {
    calls,
    async sendMovement(payload) {
      calls.push(payload);
      if (!ok) return { ok: false, status: 500, error: 'Fallo simulado' };
      return {
        ok: true,
        status: 200,
        data: { codigo: payload.codigo, comando: `CMD_${payload.codigo}` },
      };
    },
    async fetchEstado() {
      return { ok: true, status: 200, data: { comando: 'DETENER', codigo: 9 } };
    },
  };
}

test('DEMO es predeterminado y no genera peticiones HTTP hacia AWS', async () => {
  const motion = new TwinMotionController();
  const api = createMockApi();
  const sync = new TwinSyncManager({ vehicleId: 1, motionController: motion, apiClient: api });

  assert.equal(sync.mode, 'DEMO');
  const res = await sync.dispatchCommand({ codigo: 1, nombre: 'AVANZAR', nowMs: 10 });
  assert.equal(res.ok, true);
  assert.equal(res.mode, 'DEMO');
  assert.equal(api.calls.length, 0);
  assert.equal(motion.motion.active, true);
});

test('REAL exige habilitación explícita, API y WSS; no anima por HTTP solo sino por evento WSS válido', async () => {
  const motion = new TwinMotionController();
  const api = createMockApi();
  const sync = new TwinSyncManager({ vehicleId: 1, motionController: motion, apiClient: api });

  sync.setMode('REAL');
  assert.equal(sync.realArmed, false);
  assert.equal(sync.health.rdsStatus, 'No disponible');
  assert.equal(sync.armReal().ok, false);

  sync.updateHealth({ apiAvailable: true, wsConnected: false });
  assert.equal(sync.health.rdsStatus, 'No disponible');

  sync.updateHealth({ apiAvailable: true, wsConnected: true });
  assert.equal(sync.health.rdsStatus, 'Disponible');
  assert.equal(sync.armReal().ok, true);

  // Enviar comando REST: debe quedar aceptado HTTP, pero SIN animar aún
  const res = await sync.dispatchCommand({ codigo: 5, nombre: 'SUBIR_BRAZO', nowMs: 100 });
  assert.equal(res.acceptedHttp, true);
  assert.equal(api.calls.length, 1);
  assert.equal(motion.motion.active, false, 'El gemelo REAL no debe animarse solo por HTTP');

  // Llega evento WSS válido -> ahora sí anima y mide latencia
  const wsRes = sync.handleWsEvent(
    {
      evento: 'MOVIMIENTO_INDIVIDUAL',
      id_vehiculo: 1,
      codigo: 5,
      comando: 'SUBIR_BRAZO',
      origen: 'CONTROL_MANUAL',
      timestamp: '2026-12-10T18:00:00.000Z',
    },
    200,
  );
  assert.equal(wsRes.animated, true);
  assert.equal(motion.motion.active, true);
  assert.equal(motion.motion.codigo, 5);

  sync.markFrameRendered(204.5);
  assert.equal(sync.lastWsLatencyMs, 4.5);
});

test('WSS filtra otro vehículo, descarta duplicados, obsoletos y no reproduce ESTADO_INICIAL', () => {
  const motion = new TwinMotionController();
  const sync = new TwinSyncManager({ vehicleId: 1, motionController: motion });
  sync.setMode('REAL');
  sync.updateHealth({ apiAvailable: true, wsConnected: true });
  sync.armReal();

  // Otro vehículo
  const wrongVeh = sync.handleWsEvent({
    evento: 'MOVIMIENTO_INDIVIDUAL',
    id_vehiculo: 2,
    codigo: 1,
    timestamp: '2026-12-10T18:00:00Z',
  });
  assert.equal(wrongVeh.accepted, false);

  // Snapshot inicial -> sin replay
  const initSnap = sync.handleWsEvent({
    evento: 'ESTADO_INICIAL',
    id_vehiculo: 1,
    codigo: 1,
    comando: 'AVANZAR',
    timestamp: '2026-12-10T18:00:00Z',
  });
  assert.equal(initSnap.animated, false);
  assert.equal(sync.poseReliability, 'UNKNOWN_NO_TELEMETRY');

  // Evento válido
  const evt1 = {
    evento: 'MOVIMIENTO_INDIVIDUAL',
    id_vehiculo: 1,
    codigo: 1,
    comando: 'AVANZAR',
    timestamp: '2026-12-10T18:01:00.000Z',
  };
  assert.equal(sync.handleWsEvent(evt1, 100).accepted, true);

  // Duplicado exacto -> rechazado
  assert.equal(sync.handleWsEvent(evt1, 120).accepted, false);

  // Obsoleto -> rechazado
  const stale = sync.handleWsEvent(
    {
      evento: 'MOVIMIENTO_INDIVIDUAL',
      id_vehiculo: 1,
      codigo: 2,
      comando: 'RETROCEDER',
      timestamp: '2026-12-10T18:00:30.000Z',
    },
    130,
  );
  assert.equal(stale.accepted, false);
});

test('Pérdida WSS desarma REAL, detiene animación y exige rearme manual; STOP advierte si no hay red', async () => {
  const motion = new TwinMotionController();
  const apiFail = createMockApi({ ok: false });
  const sync = new TwinSyncManager({ vehicleId: 1, motionController: motion, apiClient: apiFail });

  sync.setMode('REAL');
  sync.updateHealth({ apiAvailable: true, wsConnected: true });
  sync.armReal();

  sync.handleWsEvent(
    {
      evento: 'MOVIMIENTO_INDIVIDUAL',
      id_vehiculo: 1,
      codigo: 1,
      comando: 'AVANZAR',
      timestamp: '2026-12-10T18:05:00Z',
    },
    100,
  );
  assert.equal(motion.motion.active, true);

  sync.handleWsDisconnect('Cierre 1006');
  assert.equal(sync.realArmed, false);
  assert.equal(sync.health.rdsStatus, 'No disponible');
  assert.equal(motion.motion.active, false);

  // Reconexión no re-arma ni reproduce órdenes
  await sync.handleWsReconnect();
  assert.equal(sync.realArmed, false);
  assert.equal(sync.health.rdsStatus, 'Disponible');

  // STOP con API caída detiene local y advierte
  sync.updateHealth({ apiAvailable: false });
  const stopRes = await sync.emergencyStop('Test desconexión');
  assert.equal(stopRes.stopSent, false);
  assert.ok(stopRes.warning);
});
