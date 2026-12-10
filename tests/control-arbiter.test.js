import test from 'node:test';
import assert from 'node:assert/strict';
import { CONTROL_SOURCES, ControlArbiter } from '../js/control-arbiter.js';

test('Solo una fuente activa a la vez y el cambio emite DETENER + desactivación previa', async () => {
  const dispatched = [];
  const deactivated = [];
  const arbiter = new ControlArbiter({
    initialSource: CONTROL_SOURCES.MANUAL,
    onDispatchCommand: async (cmd) => {
      dispatched.push(cmd);
      return { ok: true };
    },
    onSourceDeactivate: async (src) => {
      deactivated.push(src);
    },
  });

  // Bloquea fuente inactiva
  const blocked = await arbiter.submitFromSource(CONTROL_SOURCES.CV, { codigo: 1, nombre: 'AVANZAR' });
  assert.equal(blocked.blockedByArbiter, true);

  // Cambio MANUAL -> CV emite DETENER (9) y desactiva MANUAL
  await arbiter.setActiveSource(CONTROL_SOURCES.CV);
  assert.deepEqual(deactivated, [CONTROL_SOURCES.MANUAL]);
  assert.equal(dispatched[0].codigo, 9);
  assert.equal(arbiter.activeSource, CONTROL_SOURCES.CV);

  // STOP prioritario funciona incluso desde otra fuente
  await arbiter.submitFromSource(CONTROL_SOURCES.SENSORES, { codigo: 9, nombre: 'DETENER' });
  assert.equal(dispatched[1].codigo, 9);
});

test('Voz IA conserva confirmación explícita obligatoria antes de ejecutar', async () => {
  const dispatched = [];
  const arbiter = new ControlArbiter({
    initialSource: CONTROL_SOURCES.VOZ_IA,
    onDispatchCommand: async (cmd) => {
      dispatched.push(cmd);
      return { ok: true };
    },
  });

  // Intento directo sin confirmación debe bloquearse
  const direct = await arbiter.submitFromSource(CONTROL_SOURCES.VOZ_IA, { codigo: 5, nombre: 'SUBIR_BRAZO' });
  assert.equal(direct.requiresConfirmation, true);
  assert.equal(dispatched.length, 0);

  // Propuesta inválida rechazada
  const bad = arbiter.stageVoiceProposal({ valido: false, razon: 'Fuera de catálogo' });
  assert.equal(bad.ok, false);

  // Propuesta válida + confirmación explícita ejecuta
  const staged = arbiter.stageVoiceProposal({
    valido: true,
    transcripcion: 'sube el brazo',
    codigo: 'SUBIR_BRAZO',
    codigo_numerico: 5,
    duracion_ms: 800,
    proveedor: 'gemini',
  });
  assert.equal(staged.ok, true);
  assert.equal(dispatched.length, 0);

  await arbiter.confirmVoiceProposal();
  assert.equal(dispatched.length, 1);
  assert.equal(dispatched[0].codigo, 5);
  assert.equal(arbiter.pendingVoiceProposal, null);
});
