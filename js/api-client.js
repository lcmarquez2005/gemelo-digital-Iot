/**
 * Cliente REST modular reutilizado para las 21 APIs FastAPI en AWS EC2.
 * Respeta contratos reales (sin inventar endpoints ni ocultar errores).
 */

import { DEFAULT_NETWORK_CONFIG, TWIN_DEFAULT_CONFIG } from './config.js';

export class ApiClient {
  constructor({
    apiBaseUrl,
    vehicleId = DEFAULT_NETWORK_CONFIG.vehicleId,
    originTag = DEFAULT_NETWORK_CONFIG.originTag,
    timeoutMs = DEFAULT_NETWORK_CONFIG.requestTimeoutMs,
    authToken = '',
    guestToken = '',
    minDispatchGapMs = TWIN_DEFAULT_CONFIG.rateLimitMinMs,
  }) {
    this.apiBaseUrl = String(apiBaseUrl || '').replace(/\/+$/, '');
    this.vehicleId = Number(vehicleId);
    this.originTag = originTag;
    this.timeoutMs = timeoutMs;
    this.authToken = String(authToken || '').trim();
    this.guestToken = String(guestToken || '').trim();
    this.minDispatchGapMs = minDispatchGapMs;
    this.lastMovementDispatchAt = 0;
  }

  updateSettings({ apiBaseUrl, vehicleId, originTag, authToken, guestToken }) {
    if (apiBaseUrl !== undefined) this.apiBaseUrl = String(apiBaseUrl).replace(/\/+$/, '');
    if (vehicleId !== undefined) this.vehicleId = Number(vehicleId);
    if (originTag !== undefined) this.originTag = originTag;
    if (authToken !== undefined) this.authToken = String(authToken || '').trim();
    if (guestToken !== undefined) this.guestToken = String(guestToken || '').trim();
  }

  async _request(path, { method = 'GET', body = null, timeoutMs = this.timeoutMs, auth = false } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const headers = { Accept: 'application/json' };
    if (body !== null) headers['Content-Type'] = 'application/json';
    if (auth && this.authToken) {
      headers.Authorization = `Bearer ${this.authToken}`;
    }
    const url = `${this.apiBaseUrl}${path}`;

    try {
      const response = await fetch(url, {
        method,
        headers,
        body: body !== null ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      const text = await response.text();
      let data = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          return { ok: false, status: response.status, error: 'Respuesta JSON inválida de API AWS', data: null };
        }
      }

      if (!response.ok) {
        const detail = data?.detail || data?.message || `HTTP ${response.status}`;
        return {
          ok: false,
          status: response.status,
          error: typeof detail === 'string' ? detail : JSON.stringify(detail),
          data,
        };
      }

      return { ok: true, status: response.status, data, error: null };
    } catch (err) {
      const isAbort = err?.name === 'AbortError';
      return {
        ok: false,
        status: 0,
        error: isAbort
          ? `Timeout (${timeoutMs} ms) en ${url}; abortar no garantiza cancelación en servidor`
          : `${err?.name || 'Error'}: ${err?.message || 'Error de red'}`,
        data: null,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async checkHealth() {
    return this._request('/status', { method: 'GET', timeoutMs: 4500 });
  }

  async fetchVehicle(vehicleId = this.vehicleId) {
    return this._request(`/vehiculos/${vehicleId}`, { method: 'GET' });
  }

  async fetchCatalog(vehicleId = this.vehicleId) {
    return this._request(`/vehiculos/${vehicleId}/comandos`, { method: 'GET' });
  }

  async fetchEstado(vehicleId = this.vehicleId) {
    return this._request(`/vehiculos/${vehicleId}/estado`, { method: 'GET' });
  }

  async fetchHistorial(vehicleId = this.vehicleId) {
    return this._request(`/vehiculos/${vehicleId}/historial`, { method: 'GET' });
  }

  async fetchDemos(vehicleId = this.vehicleId) {
    return this._request(`/vehiculos/${vehicleId}/demos`, { method: 'GET' });
  }

  async fetchDemoMovimientos(idDemo) {
    return this._request(`/demos/${Number(idDemo)}/movimientos`, { method: 'GET' });
  }

  async iniciarDemo(idDemo, { vehicleId = this.vehicleId, factorTiempo = 1.0 } = {}) {
    return this._request(
      `/vehiculos/${vehicleId}/demos/${Number(idDemo)}/iniciar?factor_tiempo=${encodeURIComponent(factorTiempo)}`,
      { method: 'POST', auth: true },
    );
  }

  async cancelarDemo(vehicleId = this.vehicleId) {
    return this._request(`/vehiculos/${vehicleId}/demos/cancelar`, { method: 'POST', auth: true });
  }

  /**
   * Envía movimiento individual validando código entero y respetando limitación de frecuencia
   * (excepto código 9 DETENER que tiene prioridad inmediata).
   */
  async sendMovement({ codigo, vehicleId = this.vehicleId, origin = this.originTag, nowMs = Date.now() }) {
    const numCodigo = Number(codigo);
    if (!Number.isInteger(numCodigo) || numCodigo < 1 || numCodigo > 12) {
      return { ok: false, status: 0, error: `Código numérico fuera de catálogo (${codigo})`, data: null };
    }

    if (numCodigo !== 9 && nowMs - this.lastMovementDispatchAt < this.minDispatchGapMs) {
      return {
        ok: false,
        status: 429,
        error: `Frecuencia de comandos limitada (${this.minDispatchGapMs} ms mínimo entre envíos).`,
        data: null,
      };
    }
    this.lastMovementDispatchAt = nowMs;

    const query = this.guestToken ? `?guest_token=${encodeURIComponent(this.guestToken)}` : '';
    return this._request(`/vehiculos/${vehicleId}/movimiento${query}`, {
      method: 'POST',
      auth: true,
      body: {
        codigo: numCodigo,
        origen: String(origin || this.originTag).slice(0, 40),
      },
    });
  }
}
