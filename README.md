# Práctica 5.4 — Gemelo Digital 3D (CONTROL Unificado)

Aplicación web **CONTROL** unificada con **Gemelo Digital tridimensional articulado** mediante **Three.js (PBR)**, que replica la excavadora RC de aleación de 11 canales escala **1:64**, integrando en un árbitro común las cuatro modalidades de control previas (**Joystick/Manual**, **Visión por Computadora**, **Giroscopio/Acelerómetro** e **IA por Voz**), conectadas a las **21+ APIs FastAPI en AWS EC2**, **Amazon RDS MySQL** y **WebSocket Seguro (`WSS`)**.

**Asignatura:** Implementación de Soluciones IoT · TecNM Campus Pachuca  
**Docente:** M.C. Víctor Manuel Pinedo Fernández  
**Autor:** Luis Carlos Márquez Strociak · 2026  

---

## 1. Arquitectura y Flujo de Datos

```text
Fuentes de Entrada (Exclusión Mutua Estricta — ControlArbiter)
  ├─ 1. MANUAL   (manual-joystick.js: Joystick táctil, Cruceta, Teclado)
  ├─ 2. CV       (camera.js + hand-tracker.js + gesture-engine.js: 21 landmarks)
  ├─ 3. SENSORES (sensor-manager.js + orientation-engine.js + shake-engine.js)
  └─ 4. VOZ_IA   (audio-manager.js + ai-client.js + confirmación explícita)
        │
        ▼ (Al cambiar de fuente -> DETENER código 9 inmediato)
  TwinSyncManager (js/twin-sync.js)
  ├─ Modo DEMO (predeterminado): ejecución local sin tráfico físico a AWS
  └─ Modo REAL (desarmado por defecto):
        ├─ POST /vehiculos/{id}/movimiento (api-client.js) -> Aceptación HTTP (NO anima)
        └─ WSS /ws/{id} (ws-client.js) -> Eventos válidos -> Animación + Latencia
              │
              ▼
  TwinMotionController (js/twin-motion.js — Cinemática pura)
  └─ Delta acotado (<=0.05s), orugas diferenciales v=(vR+vL)/2, ω=(vR-vL)/L,
     límites angulares y tope anti-penetración con el suelo (y >= 0)
              │
              ▼
  Visor 3D Three.js PBR (js/twin-model.js — OrbitControls, 6 vistas, GLB export)
```

---

## 2. Árbol de Archivos

```text
practica-5-4-gemelo-digital/
├── .github/workflows/deploy-pages.yml   # Despliegue automático en GitHub Pages
├── .gitignore
├── dev-server.mjs                       # Servidor estático local + proxy /api y /voice-api (puerto 5177)
├── favicon.svg
├── index.html                           # Interfaz responsiva Bootstrap 5 + ImportMap Three.js 0.170.0
├── package.json                         # Scripts dev y test (Node >= 20, sin bundler obligatorio)
├── README.md
├── css/
│   └── styles.css                       # Visor 3D central, HUD, joystick, cruceta y consola
├── js/
│   ├── app.js                           # Orquestador principal y bucle único requestAnimationFrame
│   ├── config.js                        # Catálogo real, URLs AWS/Voz, límites y validadores sin secretos
│   ├── api-client.js                    # Cliente REST para las 21+ APIs en AWS EC2
│   ├── ws-client.js                     # Cliente WSS con filtro por vehículo y reconexión controlada
│   ├── twin-model.js                    # Modelo 3D PBR articulado (CanvasTextures, 3 pistones, LED)
│   ├── twin-motion.js                   # Motor cinemático puro (delta-time, límites, orugas, suelo)
│   ├── twin-sync.js                     # Sincronización DEMO/REAL, deduplicación, latencia y pose estimada
│   ├── control-arbiter.js               # Árbitro de exclusión mutua para las 4 fuentes + STOP
│   ├── manual-joystick.js               # Joystick táctil, cruceta y teclado (4.1)
│   ├── camera.js                        # Captura de cámara local (5.1)
│   ├── hand-tracker.js                  # MediaPipe HandLandmarker 21 puntos (5.1)
│   ├── gesture-engine.js                # Interpretación geométrica de gestos (5.1)
│   ├── sensor-manager.js                # DeviceOrientation / DeviceMotion + simulador (5.2)
│   ├── orientation-engine.js            # Orientación relativa y zona muerta (5.2)
│   ├── shake-engine.js                  # Detección de sacudidas en mundo Z (5.2)
│   ├── audio-manager.js                 # Grabación WebM/Opus <= 8 s / 2 MB (5.3)
│   └── ai-client.js                     # Cliente servicio auxiliar /voice/interpret (5.3)
└── tests/
    ├── model-specs.test.js              # Dimensiones, jerarquía, catálogo y mixed content
    ├── twin-motion.test.js              # Cinemática diferencial, límites, suelo y delta-time
    ├── twin-sync.test.js                # DEMO/REAL, deduplicación, obsoletos, desconexión y STOP
    └── control-arbiter.test.js          # Exclusión mutua, cambio de fuente y confirmación IA
```

---

## 3. Tabla de Dimensiones y Desviaciones (Escala 1:64 en metros)

Medidas objetivo tomadas de [`docs/especificaci_n_del_modelo_3d_three_js.md`](../docs/especificaci_n_del_modelo_3d_three_js.md) frente a la cinemática directa en pose de trabajo (`excavator_root`, `y = 0` suelo, frente `+Z`):

| Dimensión / Componente | Medida real objetivo (m) | Medida virtual (m) | Error relativo | Cumple (`<= 5%`) |
| :--- | :---: | :---: | :---: | :---: |
| Largo total (pose de trabajo) | `0.1700` | `0.1757` | `3.34 %` | Sí |
| Ancho total (borde a borde orugas) | `0.0450` | `0.0450` | `0.00 %` | Sí |
| Altura total (punto más alto brazo) | `0.0800` | `0.0805` | `0.66 %` | Sí |
| Largo de oruga (`track_left/right`) | `0.0680` | `0.0680` | `0.00 %` | Sí |
| Separación centros orugas (`L`) | `0.0340` | `0.0340` | `0.00 %` | Sí |
| Saliente frontal orugas vs cabina | `0.010–0.012` | `0.0110` | `0.00 %` | Sí |
| Longitud brazo principal (`boom`) | `0.0740` | `0.0740` | `0.00 %` | Sí |
| Longitud brazo secundario (`stick`) | `0.0440` | `0.0440` | `0.00 %` | Sí |
| Altura mínima cucharón en reposo | `> 0.0000` | `0.0331` | — | Sobre suelo |

### Límites Angulares Seguros (`KINEMATIC_LIMITS`)
| Articulación (`THREE.Group`) | Eje local | Pose inicial | Mínimo | Máximo |
| :--- | :---: | :---: | :---: | :---: |
| `turret_pivot` | `Y` (vertical) | `0 rad` (`0°`) | `-π rad` (`-180°`) | `+π rad` (`+180°`) |
| `boom_pivot` | `X` (transversal) | `-0.68 rad` (`-39°`) | `-1.05 rad` (`-60°`) | `+0.22 rad` (`+12.6°`) |
| `stick_pivot` | `X` (transversal) | `+1.28 rad` (`+73°`) | `+0.45 rad` (`+25.8°`) | `+2.05 rad` (`+117.5°`) |
| `bucket_pivot` | `X` (transversal) | `+0.65 rad` (`+37°`) | `-0.35 rad` (`-20°`) | `+1.55 rad` (`+88.8°`) |

---

## 4. Tabla Real de Movimientos y Mapeo (`id_vehiculo = 1`)

| Código | Nombre RDS | Acción en Gemelo Digital 3D | Duración máx. autorizada |
| :---: | :--- | :--- | :---: |
| `1` | `AVANZAR` | `vL = +0.065 m/s`, `vR = +0.065 m/s`, avance `+Z` y texturas oruga | `1500 ms` (tope `4000 ms`) |
| `2` | `RETROCEDER` | `vL = -0.065 m/s`, `vR = -0.065 m/s`, retroceso `-Z` | `1500 ms` (tope `4000 ms`) |
| `3` | `GIRAR_IZQUIERDA` | `vL = -0.032 m/s`, `vR = +0.032 m/s` (`ω = +1.88 rad/s`) | `1200 ms` (tope `4000 ms`) |
| `4` | `GIRAR_DERECHA` | `vL = +0.032 m/s`, `vR = -0.032 m/s` (`ω = -1.88 rad/s`) | `1200 ms` (tope `4000 ms`) |
| `5` | `SUBIR_BRAZO` | Eleva `boom_pivot` y acompaña `stick_pivot`/`bucket_pivot` | `1400 ms` (tope `4000 ms`) |
| `6` | `BAJAR_BRAZO` | Desciende `boom_pivot` con tope de seguridad sobre `y = 0` | `1400 ms` (tope `4000 ms`) |
| `7` | `ABRIR_PALA` | Rota `turret_pivot` derecha (`-Y`) y abre `bucket_pivot` | `1200 ms` (tope `4000 ms`) |
| `8` | `CERRAR_PALA` | Rota `turret_pivot` izquierda (`+Y`) y cierra `bucket_pivot` | `1200 ms` (tope `4000 ms`) |
| `9` | `DETENER` | Parada prioritaria inmediata (`vL=vR=0`, articulaciones=0) | Inmediato |
| `10` | `ENCENDER` | Alterna estado lógico de encendido del sistema | Toggle |
| `11` | `TOGGLE_MUSIC` | Alterna estado lógico de audio/música | Toggle |
| `12` | `TOGGLE_LIGHT` | Enciende/apaga domo LED `#b5e61d` en techo de cabina | Toggle |

---

## 5. Ejecución Local, Pruebas y Publicación en GitHub Pages

```bash
# 1. Servidor de desarrollo local con proxy /api -> AWS EC2 y /voice-api -> Voz IA
pnpm dev
# Abrir http://localhost:5177

# 2. Pruebas unitarias (cinemática, sincronización, árbitro y especificaciones)
pnpm test
```

### Seguridad y Rigor Técnico
- **Sin secretos en cliente:** cero claves de AWS, RDS, Gemini o Groq en el repositorio; tokens opcionales solo en memoria.
- **Mixed Content bloqueado:** en páginas `https://`, `validateNetworkSettings` exige `https://` y `wss://`.
- **Pose estimada:** el hardware actual (`ESP32 + 74HC595 + PC817`) no cuenta con encoders ni IMU de retorno; toda pose renderizada se identifica explícitamente como **pose estimada sin sensores físicos**.
- **RDS:** al no existir endpoint dedicado de diagnóstico SQL, el indicador `RDS` reporta `Sin verificar`.
- **GitHub Pages:** rutas relativas (`./css/styles.css`, `./js/app.js`, `./favicon.svg`) + workflow `.github/workflows/deploy-pages.yml` habilitado para las ramas `main` y `practica-5-4-gemelo-digital`.
