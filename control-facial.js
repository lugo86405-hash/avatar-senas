/**
 * Avatar Señas · Módulo 2: Control facial
 *
 * Convierte nombres de expresión ("sonrisa", "asentir") en movimiento del rostro
 * y de la cabeza. Tiene tres capas, de la más concreta a la más general:
 *
 *   Morph target → la forma real guardada en el modelo ('mouth-open').
 *   BLENDSHAPES  → nombre lógico estable que usa el proyecto (boca_abierta).
 *   EXPRESIONES  → lo que llega en el JSON de glosas ("sonrisa", "asentir").
 *
 * Si cambias de avatar, normalmente basta con editar BLENDSHAPES. El resto del
 * proyecto, incluido el servicio de NLP, no se entera del cambio.
 *
 * v79 · Rig híbrido ARKit. Si el modelo trae los 52 blendshapes estándar de Apple
 * ARKit (Adam desde scripts/generar_arkit_adam.py), el rostro pasa al modo
 * ARKIT_HYBRID: cada expresión tiene su receta en RECETAS_ARKIT, los morphs entran
 * con una envolvente escalonada (la parte de arriba de la cara antes que la de
 * abajo) y el parpadeo es el de ARKit. Los huesos solo se usan para la cabeza, el
 * cuello y el tronco, sumados encima del clip; nunca para la cara, así que no hay
 * doble deformación ni choque con los clips (que solo animan huesos del cuerpo).
 * Un .glb sin ARKit sigue con el modo LEGACY de siempre (BLENDSHAPES).
 */

import * as THREE from 'three';

/**
 * Intensidad global del rostro ARKit. Todos los pesos de las recetas se multiplican por este
 * valor (y por la "escala" propia de la receta, si tiene): objetivo =
 * Math.min(1, peso × INTENSIDAD_GLOBAL × escala), sin pasar el tope anatómico de LIMITES_ARKIT.
 * Súbelo o bájalo para toda la cara a la vez.
 * v81: 1.10 (antes 0.85). En LSC la cara es gramática y debe leerse en plano medio.
 */
export const INTENSIDAD_GLOBAL = 1.1;

/* ==========================================================================
   Configuración
   ========================================================================== */

/**
 * Nombre lógico → morph targets del modelo y su peso (0–1).
 * Las claves internas deben coincidir exactamente con los shape keys del .glb.
 * Compruébalas en la consola con: avatarViewer.expressionNames
 */
export const BLENDSHAPES = {
  // Avatar realista: las claves internas son los 35 shape keys de la malla 'Cara'.
  // "izq" y "der" son la izquierda y la derecha del avatar.
  cejas_arriba: { ceja_int_izq: 1, ceja_int_der: 1, ceja_ext_izq: 1, ceja_ext_der: 1 },
  cejas_abajo: { ceja_baja_izq: 1, ceja_baja_der: 1, ceno: 1 },
  cejas_centro_arriba: { ceja_int_izq: 1, ceja_int_der: 1 },
  ceja_izq_arriba: { ceja_int_izq: 0.8, ceja_ext_izq: 1 },
  ceja_der_arriba: { ceja_int_der: 0.8, ceja_ext_der: 1 },
  ceno: { ceno: 1 },
  ojos_abiertos: { ojo_abierto_izq: 1, ojo_abierto_der: 1 },
  ojos_entrecerrados: { ojo_entrecerrado_izq: 1, ojo_entrecerrado_der: 1 },
  ojos_cerrados: { parpado_izq_cerrado: 1, parpado_der_cerrado: 1 },
  ojos_felices: { ojo_entrecerrado_izq: 1, ojo_entrecerrado_der: 1, parpado_izq_cerrado: 0.2, parpado_der_cerrado: 0.2 },
  ojos_enojo: { ojo_entrecerrado_izq: 0.5, ojo_entrecerrado_der: 0.5 },
  ojos_tristes: { parpado_izq_cerrado: 0.25, parpado_der_cerrado: 0.25 },
  guino: { parpado_der_cerrado: 1, ojo_entrecerrado_der: 0.5 },
  mirada_izq: { mirada_izq: 1 },
  mirada_der: { mirada_der: 1 },
  mirada_arriba: { mirada_arriba: 1 },
  mirada_abajo: { mirada_abajo: 1 },
  nariz_arrugada: { nariz_arrugada: 1 },
  mejillas_infladas: { mejilla_inflada_izq: 1, mejilla_inflada_der: 1 },
  mejilla_izq_inflada: { mejilla_inflada_izq: 1 },
  mejilla_der_inflada: { mejilla_inflada_der: 1 },
  mejillas_hundidas: { mejillas_hundidas: 1 },
  boca_abierta: { mandibula_abierta: 1 },
  boca_fruncida: { labios_o: 1 },
  labios_fruncidos: { labios_fruncidos: 1 },
  labios_estirados: { labios_estirados: 1 },
  boca_apretada: { labios_apretados: 1 },
  boca_triste: { boca_triste_izq: 1, boca_triste_der: 1 },
  boca_lado: { boca_izq: 1 },
  labio_sup_arriba: { labio_sup_arriba: 1 },
  labio_inf_abajo: { labio_inf_abajo: 1 },
  lengua_fuera: { lengua_fuera: 1 },
  sonrisa: { sonrisa_izq: 1, sonrisa_der: 1 },
  sonrisa_abierta: { sonrisa_izq: 1, sonrisa_der: 1, mandibula_abierta: 0.3, labio_sup_arriba: 0.3 },
};

/**
 * Gestos de cabeza: giran el hueso de la cabeza con un movimiento periódico.
 * Asentir y negar no son blendshapes, porque mueven el cráneo y no la piel.
 * El eje usa coordenadas del avatar: X = izquierda/derecha, Y = arriba/abajo.
 */
export const GESTOS_CABEZA = {
  asentir: { eje: [1, 0, 0], amplitud: 0.16, frecuencia: 1.7 },
  negar: { eje: [0, 1, 0], amplitud: 0.2, frecuencia: 1.9, amortiguacion: 0.7 }, // v79: cada vaivén un poco menor
  // v78: asentimiento gramatical (SÍ, VERDAD, CLARO), más suave y rápido que la expresión "asentir".
  asentir_suave: { eje: [1, 0, 0], amplitud: 0.10, frecuencia: 2.2 },
};

/**
 * Valores válidos para el campo "expresion" del JSON de glosas.
 * - rostro: nombre de BLENDSHAPES → intensidad (0–1).
 * - cabeza: nombre de GESTOS_CABEZA (opcional).
 * - postura (v61, opcional): inclinación sostenida mientras dura la expresión,
 *   en grados y sumada a lo que hace el clip. columna = tronco hacia adelante (+)
 *   o atrás (−); cuello y cabeza = hacia adelante/abajo (+) o atrás/arriba (−);
 *   ladeo = la cabeza hacia un hombro. Ej.: en una pregunta de sí o no el cuerpo
 *   se inclina un poco hacia la otra persona.
 */
export const EXPRESIONES = {
  neutral: { rostro: {} },
  sonrisa: { rostro: { sonrisa_abierta: 0.8, ojos_entrecerrados: 0.4 } },
  cejas_arriba: { rostro: { cejas_arriba: 1, ojos_abiertos: 0.4 } },
  ceno: { rostro: { cejas_abajo: 1, ojos_enojo: 0.5 } },
  boca_abierta: { rostro: { boca_abierta: 0.8 } },
  sorpresa: { rostro: { cejas_arriba: 1, ojos_abiertos: 0.9, boca_fruncida: 0.9 }, postura: { columna: -6, cabeza: -6 } }, // v81: antes −4/−4
  tristeza: { rostro: { cejas_centro_arriba: 1, ojos_tristes: 0.8, boca_triste: 0.9 }, postura: { cuello: 3, cabeza: 10 } }, // v81: cabeza antes 7
  ruego: { rostro: { cejas_centro_arriba: 0.8, ojos_entrecerrados: 0.6, boca_apretada: 0.3, sonrisa: 0.15 }, postura: { columna: 3, ladeo: 5 } }, // petición (POR_FAVOR, PERMISO); v59 según el video
  enojo: { rostro: { cejas_abajo: 1, ojos_enojo: 1, boca_apretada: 0.9 }, postura: { columna: 2, cabeza: 3 } },
  duda: { rostro: { ceja_izq_arriba: 1, boca_lado: 1 }, postura: { ladeo: -5 } },
  guino: { rostro: { guino: 1, sonrisa: 0.8 } },
  risa: { rostro: { ojos_felices: 1, sonrisa_abierta: 1, cejas_arriba: 0.3 }, postura: { cabeza: -4 } },
  asco: { rostro: { nariz_arrugada: 1, cejas_abajo: 0.6, labio_sup_arriba: 0.5 }, postura: { columna: -3, cabeza: -2 } },
  // Rasgos no manuales frecuentes en lengua de señas.
  pregunta_si_no: { rostro: { cejas_arriba: 1, ojos_abiertos: 0.5 }, postura: { columna: 7, cuello: 3, cabeza: 5 } },   // cejas arriba; v81: antes 5/3/3
  pregunta_abierta: { rostro: { ceno: 1, cejas_abajo: 0.5, ojos_entrecerrados: 0.3 }, postura: { columna: 3, ladeo: 7 } }, // ceño; v81: ladeo antes 4
  mejillas_infladas: { rostro: { mejillas_infladas: 1 } },
  mejillas_hundidas: { rostro: { mejillas_hundidas: 1 } },
  labios_fruncidos: { rostro: { labios_fruncidos: 1 } },
  lengua_fuera: { rostro: { lengua_fuera: 1 } },
  // v58 · Rostro del intérprete real (video "Vocabulario Básico 2", Fundesor).
  // El ceño de pregunta_abierta acompaña toda la pregunta; sobre la seña
  // interrogativa misma la boca también se mueve:
  pregunta_wh: { rostro: { ceno: 1, cejas_abajo: 0.5, ojos_entrecerrados: 0.3, boca_triste: 1, boca_apretada: 0.35 }, postura: { columna: 3, ladeo: 7 } }, // v81: + ladeo 7 · ¿dónde?, ¿cómo?, ¿por qué?, ¿quién?: comisuras abajo
  pregunta_que: { rostro: { ceno: 1, cejas_abajo: 0.5, ojos_entrecerrados: 0.5, labio_sup_arriba: 0.6, labios_estirados: 0.4, boca_abierta: 0.15 }, postura: { columna: 3 } }, // ¿qué?: labio arriba, dientes
  pregunta_cuando: { rostro: { ceno: 1, cejas_abajo: 0.4, ojos_entrecerrados: 0.2, labios_fruncidos: 0.8, boca_fruncida: 0.3 }, postura: { columna: 3 } }, // ¿cuándo?: labios en trompa
  pregunta_cuanto: { rostro: { ceno: 1, cejas_abajo: 0.5, ojos_entrecerrados: 0.7, boca_apretada: 0.5, boca_triste: 0.35 }, postura: { columna: 3 } }, // ¿cuánto?, ¿cuál?: ojos entrecerrados
  // v59 · Saludos y cortesía (video "Vocabulario Básico 1", Fundesor).
  pregunta_amable: { rostro: { cejas_arriba: 0.8, ojos_abiertos: 0.3, sonrisa: 0.45 }, postura: { columna: 3, ladeo: 4 } }, // ¿cómo estás?: cejas arriba y media sonrisa
  contento: { rostro: { cejas_arriba: 0.5, ojos_abiertos: 0.3, sonrisa: 0.55 }, postura: { cabeza: -3 } },       // BIEN
  sonrisa_suave: { rostro: { sonrisa: 0.5, ojos_entrecerrados: 0.5 } },                  // GRACIAS, CON GUSTO, BUENAS TARDES
  somnoliento: { rostro: { ojos_cerrados: 0.45, ojos_entrecerrados: 0.4, sonrisa: 0.2 }, postura: { cabeza: 3, ladeo: 6 } }, // BUENAS NOCHES
  pena: { rostro: { cejas_centro_arriba: 1, ceno: 0.3, boca_triste: 0.6, boca_apretada: 0.4 }, postura: { cuello: 2, cabeza: 5 } }, // PERDÓN
  lo_siento: { rostro: { cejas_centro_arriba: 0.8, ojos_cerrados: 0.8, boca_triste: 0.7 }, postura: { cuello: 3, cabeza: 8 } },   // LO SIENTO: ojos cerrados
  alegre: { rostro: { cejas_arriba: 0.7, ojos_abiertos: 0.3, sonrisa_abierta: 0.7 }, postura: { cabeza: -4 } },  // FELIZ CUMPLEAÑOS
  // Pronombres: labios hacia adelante; en ÉL/ELLA la mirada sigue al índice.
  pronombre: { rostro: { labios_fruncidos: 0.6 } },
  pronombre_izq: { rostro: { labios_fruncidos: 0.5, mirada_izq: 0.8 } },
  pronombre_der: { rostro: { labios_fruncidos: 0.5, mirada_der: 0.8 } },
  asentir: { rostro: { sonrisa: 0.4 }, cabeza: 'asentir' },
  negar: { rostro: { cejas_abajo: 0.5 }, cabeza: 'negar' },
  // v78 · Morfemas de grado: la cara dice "muy" y "poco" sobre la seña.
  intensidad_alta: { rostro: { cejas_abajo: 0.45, ojos_entrecerrados: 0.35, mejillas_infladas: 0.25 } }, // MUY GRANDE, MUY LEJOS
  intensidad_baja: { rostro: { labios_fruncidos: 0.4, ojos_entrecerrados: 0.25, cejas_centro_arriba: 0.2 } }, // POCO, CERCA, PEQUEÑO
  esfuerzo: { rostro: { cejas_abajo: 0.55, boca_apretada: 0.45, ojos_entrecerrados: 0.4 } },          // DIFÍCIL, PESADO
};

/* ==========================================================================
   v79 · Modo ARKIT_HYBRID
   ========================================================================== */

/** Los 52 blendshapes estándar de Apple ARKit, en el orden de Apple. */
export const ARKIT_52 = [
  'browInnerUp', 'browDownLeft', 'browDownRight', 'browOuterUpLeft', 'browOuterUpRight',
  'eyeBlinkLeft', 'eyeBlinkRight', 'eyeLookDownLeft', 'eyeLookDownRight', 'eyeLookInLeft', 'eyeLookInRight',
  'eyeLookOutLeft', 'eyeLookOutRight', 'eyeLookUpLeft', 'eyeLookUpRight', 'eyeSquintLeft', 'eyeSquintRight',
  'eyeWideLeft', 'eyeWideRight', 'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight', 'noseSneerLeft', 'noseSneerRight',
  'jawForward', 'jawLeft', 'jawRight', 'jawOpen', 'mouthClose', 'mouthFunnel', 'mouthPucker', 'mouthLeft', 'mouthRight',
  'mouthSmileLeft', 'mouthSmileRight', 'mouthFrownLeft', 'mouthFrownRight', 'mouthDimpleLeft', 'mouthDimpleRight',
  'mouthStretchLeft', 'mouthStretchRight', 'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower', 'mouthShrugUpper',
  'mouthPressLeft', 'mouthPressRight', 'mouthLowerDownLeft', 'mouthLowerDownRight', 'mouthUpperUpLeft',
  'mouthUpperUpRight', 'tongueOut',
];
/** Con estos presentes se considera que el modelo es un rig híbrido ARKit. */
const ARKIT_MINIMO = ['browInnerUp', 'eyeBlinkLeft', 'eyeBlinkRight', 'jawOpen', 'mouthSmileLeft', 'mouthSmileRight'];

/**
 * Equivalencia de los 35 shape keys del proyecto en ARKit. Es la misma fórmula con que
 * rb_expr.py los creó a partir de las claves de Rocketbox, así que una expresión sin receta
 * propia se ve en ARKit igual que antes. "izq"/"der" = Left/Right (lados del avatar).
 */
export const PROYECTO_A_ARKIT = {
  ceja_int_izq: { browInnerUp: 0.6 }, ceja_int_der: { browInnerUp: 0.6 },
  ceja_ext_izq: { browOuterUpLeft: 1 }, ceja_ext_der: { browOuterUpRight: 1 },
  ceja_baja_izq: { browDownLeft: 1 }, ceja_baja_der: { browDownRight: 1 },
  ceno: { browDownLeft: 0.6, browDownRight: 0.6 },
  parpado_izq_cerrado: { eyeBlinkLeft: 1 }, parpado_der_cerrado: { eyeBlinkRight: 1 },
  ojo_abierto_izq: { eyeWideLeft: 1 }, ojo_abierto_der: { eyeWideRight: 1 },
  ojo_entrecerrado_izq: { eyeSquintLeft: 1, eyeBlinkLeft: 0.25 }, ojo_entrecerrado_der: { eyeSquintRight: 1, eyeBlinkRight: 0.25 },
  nariz_arrugada: { noseSneerLeft: 1, noseSneerRight: 1 },
  mejilla_inflada_izq: { cheekPuff: 0.8 }, mejilla_inflada_der: { cheekPuff: 0.8 },
  mejillas_hundidas: { mouthPucker: 0.3 },
  mandibula_abierta: { jawOpen: 1 },
  sonrisa_izq: { mouthSmileLeft: 1, cheekSquintLeft: 0.5 }, sonrisa_der: { mouthSmileRight: 1, cheekSquintRight: 0.5 },
  boca_triste_izq: { mouthFrownLeft: 1 }, boca_triste_der: { mouthFrownRight: 1 },
  labios_fruncidos: { mouthPucker: 1 },
  labios_o: { mouthFunnel: 1, jawOpen: 0.2 },
  labios_apretados: { mouthPressLeft: 1, mouthPressRight: 1, mouthRollLower: 0.3 },
  labio_sup_arriba: { mouthUpperUpLeft: 1, mouthUpperUpRight: 1 },
  labio_inf_abajo: { mouthLowerDownLeft: 1, mouthLowerDownRight: 1 },
  boca_izq: { mouthLeft: 1 }, boca_der: { mouthRight: 1 },
  labios_estirados: { mouthStretchLeft: 1, mouthStretchRight: 1 },
  lengua_fuera: { tongueOut: 1, jawOpen: 0.7 },
  mirada_izq: { eyeLookOutLeft: 1, eyeLookInRight: 1 }, mirada_der: { eyeLookInLeft: 1, eyeLookOutRight: 1 },
  mirada_arriba: { eyeLookUpLeft: 1, eyeLookUpRight: 1 }, mirada_abajo: { eyeLookDownLeft: 1, eyeLookDownRight: 1 },
};

/**
 * Recetas ARKit (pesos 0–1) de las expresiones que emiten procesador_lsc.py y cerebro-local.js
 * (v77 + v78). Las expresiones de EXPRESIONES que no están aquí se traducen solas desde su
 * receta antigua con PROYECTO_A_ARKIT. La postura y los gestos de cabeza siguen saliendo de
 * EXPRESIONES en los dos modos.
 *
 * v81 · Pesos para lectura comunicativa en plano medio (la cara es gramática en LSC).
 * calibrarReceta() los revisa al usarlos (topes de LIMITES_ARKIT y asimetría si un par viene igual).
 * Al morph llega min(1, peso × INTENSIDAD_GLOBAL × escala), sin pasar el tope anatómico. Cada receta
 * puede llevar su propia "escala" (1 si no la tiene), por ejemplo: sorpresa: { ..., escala: 1.1 }.
 */
const _WH = { browDownLeft: 0.88, browDownRight: 0.84, browInnerUp: 0.2, eyeSquintLeft: 0.5, eyeSquintRight: 0.48,
  mouthFrownLeft: 0.4, mouthFrownRight: 0.38, mouthFunnel: 0.3 };
const _SONRISA = { mouthSmileLeft: 0.9, mouthSmileRight: 0.84, cheekSquintLeft: 0.7, cheekSquintRight: 0.65,
  eyeSquintLeft: 0.42, eyeSquintRight: 0.4, jawOpen: 0.18 };

export const RECETAS_ARKIT = {
  neutral: {},
  sonrisa: _SONRISA,                       // sonrisa Duchenne: boca, mejillas y ojos
  alegre: _SONRISA,                        // FELIZ CUMPLEAÑOS
  contento: _SONRISA,                      // BIEN
  pregunta_si_no: { browInnerUp: 0.95, browOuterUpLeft: 0.9, browOuterUpRight: 0.88, eyeWideLeft: 0.6,
    eyeWideRight: 0.58, jawForward: 0.25 },
  pregunta_abierta: _WH,
  pregunta_wh: _WH,                        // ¿dónde?, ¿cómo?, ¿por qué?, ¿quién?: ceño y comisuras abajo
  pregunta_que: { ..._WH, mouthUpperUpLeft: 0.55, mouthUpperUpRight: 0.5, jawOpen: 0.28 },   // ¿qué?: labio arriba
  pregunta_cuando: { ..._WH, mouthPucker: 0.65, mouthFunnel: 0.45, jawOpen: 0.3 },           // ¿cuándo?: trompa
  pregunta_cuanto: { ..._WH, mouthPressLeft: 0.65, mouthPressRight: 0.62, eyeSquintLeft: 0.6,
    eyeSquintRight: 0.58 },                                                                  // ¿cuánto?, ¿cuál?
  pregunta_amable: { mouthSmileLeft: 0.72, mouthSmileRight: 0.66, cheekSquintLeft: 0.5, cheekSquintRight: 0.46,
    browInnerUp: 0.65, browOuterUpLeft: 0.55, browOuterUpRight: 0.52, eyeWideLeft: 0.3, eyeWideRight: 0.28 }, // ¿cómo estás?
  negar: { browDownLeft: 0.85, browDownRight: 0.82, mouthFrownLeft: 0.65, mouthFrownRight: 0.6, mouthPressLeft: 0.65,
    mouthPressRight: 0.6, noseSneerLeft: 0.35, noseSneerRight: 0.32 }, // + oscilación amortiguada de la cabeza
  tristeza: { browInnerUp: 0.9, browDownLeft: 0.35, browDownRight: 0.35, mouthFrownLeft: 0.82, mouthFrownRight: 0.78,
    mouthRollLower: 0.45, eyeSquintLeft: 0.38, eyeSquintRight: 0.36 },
  enojo: { browDownLeft: 0.95, browDownRight: 0.9, eyeSquintLeft: 0.65, eyeSquintRight: 0.62, noseSneerLeft: 0.65,
    noseSneerRight: 0.6, mouthPressLeft: 0.75, mouthPressRight: 0.7, jawOpen: 0.2 },
  sorpresa: { browInnerUp: 0.95, browOuterUpLeft: 0.95, browOuterUpRight: 0.92, eyeWideLeft: 0.9, eyeWideRight: 0.88,
    jawOpen: 0.58, mouthFunnel: 0.4 },
  duda: { browDownLeft: 0.65, browOuterUpRight: 0.65, eyeSquintLeft: 0.45, eyeSquintRight: 0.35, mouthPucker: 0.55,
    mouthLeft: 0.38 },
  asco: { noseSneerLeft: 0.85, noseSneerRight: 0.8, browDownLeft: 0.7, browDownRight: 0.68, mouthUpperUpLeft: 0.75,
    mouthUpperUpRight: 0.7, mouthFrownLeft: 0.6, mouthFrownRight: 0.58, eyeSquintLeft: 0.6, eyeSquintRight: 0.58 },
  cejas_arriba: { browInnerUp: 0.92, browOuterUpLeft: 0.85, browOuterUpRight: 0.82, eyeWideLeft: 0.42,
    eyeWideRight: 0.4 },                   // condicionales y topicalización
  // v78 · morfemas faciales de grado
  intensidad_alta: { browDownLeft: 0.75, browDownRight: 0.72, eyeSquintLeft: 0.65, eyeSquintRight: 0.62,
    cheekPuff: 0.62, jawOpen: 0.42 },      // muy, mucho
  intensidad_baja: { mouthPucker: 0.8, eyeSquintLeft: 0.55, eyeSquintRight: 0.52, browInnerUp: 0.35 }, // poco, cerca
  esfuerzo: { browDownLeft: 0.9, browDownRight: 0.86, eyeSquintLeft: 0.75, eyeSquintRight: 0.72, mouthPressLeft: 0.85,
    mouthPressRight: 0.8, mouthStretchLeft: 0.5, mouthStretchRight: 0.48 }, // difícil, pesado
};

/**
 * Calibración de las recetas (v80, revisada en v81). Desde v81 LIMITES_ARKIT solo son topes
 * anatómicos contra deformaciones que atraviesan la malla, no un recorte de la expresividad:
 * se aplican a la receta y también al valor final (después de INTENSIDAD_GLOBAL × escala).
 * [mínimo, máximo].
 */
export const LIMITES_ARKIT = {
  jawOpen: [0, 0.62], cheekPuff: [0, 0.65],
  browDownLeft: [0, 0.95], browDownRight: [0, 0.95],
  browInnerUp: [0, 1], browOuterUpLeft: [0, 1], browOuterUpRight: [0, 1],
  noseSneerLeft: [0, 0.8], noseSneerRight: [0, 0.8],
  mouthFrownLeft: [0, 0.95], mouthFrownRight: [0, 0.95],
  mouthSmileLeft: [0, 0.95], mouthSmileRight: [0, 0.95],
};
/**
 * Si una receta pone los dos lados iguales, el derecho queda al 92 % del izquierdo (una cara real no
 * es simétrica). Si la receta ya trae los dos lados distintos, se respetan tal cual.
 */
export const ASIMETRIA = 0.92;

const _redondear = (v) => Math.round(v * 1000) / 1000;
const _limitar = (nombre, v) => {
  const [min, max] = LIMITES_ARKIT[nombre] ?? [0, 1];
  return Math.min(max, Math.max(min, v));
};

/**
 * Aplica LIMITES_ARKIT y la asimetría a una receta. Devuelve { pesos, escala }.
 * Es idempotente: calibrar una receta ya calibrada no la cambia.
 */
export function calibrarReceta(receta = {}) {
  const { escala = 1, ...crudos } = receta;
  const pesos = {};
  for (const [nombre, v] of Object.entries(crudos)) if (v > 0) pesos[nombre] = _redondear(_limitar(nombre, Math.min(1, v)));
  for (const izq of Object.keys(pesos)) {
    if (!izq.endsWith('Left')) continue;
    const der = `${izq.slice(0, -4)}Right`;
    if (pesos[der] === pesos[izq]) pesos[der] = _limitar(der, _redondear(pesos[izq] * ASIMETRIA));
  }
  return { pesos, escala };
}

/**
 * Envolvente escalonada (Lead & Decay), en segundos. Las cejas y los párpados se adelantan
 * (lead); mejillas, nariz, mandíbula y labios entran después; al volver a cero todo decae
 * más despacio para que no haya cortes entre señas.
 */
const ENVOLVENTE = {
  // v81: más rápida para que una seña corta (0,6 s) alcance el gesto completo (antes 100, 80+160 y 280 ms).
  superior: { retraso: 0, dura: 0.06, curva: 'easeOutCubic' },
  inferior: { retraso: 0.03, dura: 0.11, curva: 'easeInOutQuad' },
  regreso: { retraso: 0, dura: 0.22, curva: 'easeOutExpo' },
};
const CURVAS = {
  easeOutCubic: (t) => 1 - (1 - t) ** 3,
  easeInOutQuad: (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2),
  easeOutExpo: (t) => (t >= 1 ? 1 : 1 - 2 ** (-10 * t)),
};
const ZONA_SUPERIOR = /^(brow|eye)/; // el resto (cheek, nose, jaw, mouth, tongue) es la zona inferior
/** Parpadeo ARKit: cada 3,2–4,8 s; cierra en 65 ms y abre en 140 ms; no con los ojos muy abiertos. */
const PARPADEO_ARKIT = { cada: [3.2, 4.8], cierra: 0.065, abre: 0.14, inhibeConEyeWide: 0.4 };

/**
 * v78 · Marcadores no manuales con valor gramatical, en radianes y sobre los ejes del avatar
 * (X = adelante/atrás, Y = giro, Z = ladeo). Se suman a la postura de la expresión: si las dos
 * empujan hacia el mismo lado gana la mayor, para no doblar la inclinación.
 *
 * Adam (Rocketbox) no tiene huesos de ojos: la mirada usa los shape keys mirada_izq/der más
 * un pequeño giro de la cabeza. 3D es la derecha del avatar (−X), así que girar hacia 3D es
 * un ángulo negativo sobre Y.
 */
export const NO_MANUALES = {
  postura: {
    centro: {},
    giro_3D: { giro: -0.24 },            // cambio de rol o primer término del contraste
    giro_3I: { giro: 0.24 },
    inclinar_atras: { columna: -0.08 },  // pasado
    inclinar_adelante: { columna: 0.09 }, // futuro
  },
  mirada: {
    camara: {},
    locus_3D: { morph: 'mirada_der', peso: 0.75, cabezaGiro: -0.10 },
    locus_3I: { morph: 'mirada_izq', peso: 0.75, cabezaGiro: 0.10 },
  },
  cabeza: {
    asentir: { gesto: 'asentir_suave' },
    ladeo_duda: { ladeo: -0.14, cabeza: -0.05 },   // hacia el mismo hombro que la expresión "duda"
    inclinar_adelante: { cabeza: 0.12 },           // tema (topicalización)
  },
};

const VELOCIDAD_ROSTRO = 14; // Con 14, llega al 95 % del gesto en unos 0,2 s.
const VELOCIDAD_CABEZA = 9; // La cabeza pesa más que la piel: reacciona más lento.
const VELOCIDAD_POSTURA = 5; // El tronco es aún más lento: llega en unos 0,6 s.
const GRADOS = Math.PI / 180;
// v64: vida mientras espera. El parpadeo y la respiración están siempre; las
// miradas de reojo, solo cuando el avatar espera señas.
const PARPADEO = { cada: [2.5, 6], dura: 0.16, doble: 0.2 };     // segundos; 20 % de las veces parpadea dos veces
const RESPIRACION = { periodo: 4.2, columna: 1.2, cuello: -0.6 }; // grados: el pecho sube y la cabeza se compensa
const MIRADAS = { cada: [3, 7], dura: [0.6, 1.4], intensidad: 0.35 };
// Hueso, eje del avatar y parte de cada componente de la postura que recibe.
// La inclinación del tronco se reparte entre las tres vértebras para que se curve.
const REPARTO_POSTURA = [
  ['columna', 'columna0', [1, 0, 0], 0.3], ['columna', 'columna1', [1, 0, 0], 0.35], ['columna', 'columna2', [1, 0, 0], 0.35],
  // v78: el giro del tronco también se reparte, para que el pecho rote y no solo la cintura.
  ['giro', 'columna0', [0, 1, 0], 0.3], ['giro', 'columna1', [0, 1, 0], 0.35], ['giro', 'columna2', [0, 1, 0], 0.35],
  ['cuello', 'cuello', [1, 0, 0], 1], ['cabeza', 'cabeza', [1, 0, 0], 1], ['ladeo', 'cabeza', [0, 0, 1], 1],
  ['cabezaGiro', 'cabeza', [0, 1, 0], 1],
];
const PARTES_POSTURA = ['columna', 'giro', 'cuello', 'cabeza', 'ladeo', 'cabezaGiro'];

/** Suma la postura de la expresión y la no manual sin doblar lo que empuja al mismo lado. */
function combinar(a, b) {
  if (a === 0 || b === 0 || Math.sign(a) !== Math.sign(b)) return a + b;
  return Math.sign(a) * Math.max(Math.abs(a), Math.abs(b));
}
const UMBRAL = 0.001; // Por debajo de este valor se considera que ya llegó.

/* ==========================================================================
   ControlFacial
   ========================================================================== */

export class ControlFacial {
  #morphs = new Map(); // nombre → { actual, objetivo, destinos: [[malla, índice]] }
  #gestos = new Map(); // nombre → { eje, frecuencia, amplitud, objetivo, fase }
  #cabeza = null;
  #rotacionBase = new THREE.Quaternion();
  #cabezaModificada = false;
  #huesosPostura = {}; // columna0..2, cuello, cabeza
  #postura = Object.fromEntries(PARTES_POSTURA.map((parte) => [parte, { actual: 0, objetivo: 0 }]));
  #posturaExpresion = {}; // v78: radianes que pide la expresión, por parte
  #gestoExpresion = null;
  #rostroExpresion = {};
  /** v78: canales no manuales activos. */
  noManual = { postura: 'centro', mirada: 'camara', cabeza: null };
  #basesPostura = new Map(); // hueso → rotación del clip, para deshacer después de dibujar
  #qPostura = new THREE.Quaternion();
  #qHueso = new THREE.Quaternion();
  #ejePostura = new THREE.Vector3();
  #enEspera = false;
  #reloj = 0;
  #parpadeo = { proximo: 2, inicio: -1, veces: 0 };
  #mirada = { proximo: 4, hasta: 0, morph: null };
  #parpadosTocados = false;
  // v79 · modo ARKIT_HYBRID
  #arkit = []; // nombres ARKit presentes en el modelo
  #recetasCalibradas = new Map(); // expresión → { pesos, escala } ya calibrados (v80)
  #manual = new Map(); // probarBlendshape(): nombre → valor fijo
  #ojosVida = {}; // mirada de reojo → [[morph, factor]]
  #parpadeoArkit = { proximo: 2, inicio: -1 };
  /** Huesos faciales que tuviera el esqueleto: se listan pero nunca se escriben. */
  huesosFaciales = [];
  /** v79: 'ARKIT_HYBRID' si el modelo trae los blendshapes de ARKit; si no, 'LEGACY'. */
  modo = 'LEGACY';

  // Objetos reutilizados: evitan crear basura en cada cuadro de animación.
  #ejeMundo = new THREE.Vector3();
  #qModelo = new THREE.Quaternion();
  #qCabeza = new THREE.Quaternion();
  #qGesto = new THREE.Quaternion();

  /** Nombre de la expresión activa. */
  expresion = 'neutral';

  /**
   * @param {object} opciones
   * @param {THREE.Mesh[]} opciones.mallas Mallas con morph targets.
   * @param {THREE.Bone} [opciones.cabeza] Hueso para asentir y negar.
   * @param {THREE.Object3D} opciones.modelo Raíz del avatar.
   * @param {object} [opciones.huesos] Huesos para la postura: columna0, columna1, columna2, cuello.
   */
  constructor({ mallas = [], cabeza = null, modelo, huesos = {} }) {
    this.modelo = modelo;
    this.#cabeza = cabeza;
    this.#huesosPostura = { ...huesos, cabeza };

    // v79: además de las mallas recibidas, se recorre el modelo y se toman todas las que
    // tienen morph targets (pueden ser varias compartiendo los mismos nombres).
    const todas = new Set(mallas);
    modelo?.traverse?.((nodo) => {
      if (nodo.isMesh && nodo.morphTargetDictionary && nodo.morphTargetInfluences) todas.add(nodo);
      if (nodo.isBone && /(eyebrow|eyeblink|jaw|lip|cheek|nose|tongue|caninus|masseter|mouth)/i.test(nodo.name)) {
        this.huesosFaciales.push(nodo.name);
      }
    });

    // Un modelo con varios materiales llega dividido en varias mallas. Cada
    // morph se registra en todas, porque si una parte no recibe el valor, la
    // cara se abre por las uniones entre materiales.
    for (const malla of todas) {
      for (const [nombre, indice] of Object.entries(malla.morphTargetDictionary)) {
        if (!this.#morphs.has(nombre)) {
          this.#morphs.set(nombre, { actual: 0, objetivo: 0, destinos: [] });
        }
        this.#morphs.get(nombre).destinos.push([malla, indice]);
      }
    }

    for (const [nombre, { eje, amplitud, frecuencia, amortiguacion = 0 }] of Object.entries(GESTOS_CABEZA)) {
      this.#gestos.set(nombre, {
        eje: new THREE.Vector3(...eje).normalize(),
        amplitudMaxima: amplitud,
        frecuencia,
        amortiguacion,
        amplitud: 0,
        objetivo: 0,
        fase: 0,
      });
    }

    // v79: rig híbrido si están los blendshapes ARKit básicos.
    if (ARKIT_MINIMO.every((nombre) => this.#morphs.has(nombre))) {
      this.modo = 'ARKIT_HYBRID';
      this.#arkit = ARKIT_52.filter((nombre) => this.#morphs.has(nombre));
      for (const nombre of this.#arkit) Object.assign(this.#morphs.get(nombre), { desde: 0, inicio: 0, env: null, escrito: 0 });
    }
    // Miradas de reojo de la espera, en los morphs de cada modo.
    for (const mirada of ['mirada_izq', 'mirada_der', 'mirada_abajo']) {
      const pares = this.modo === 'ARKIT_HYBRID'
        ? Object.entries(PROYECTO_A_ARKIT[mirada]) : [[mirada, 1]];
      const presentes = pares.filter(([nombre]) => this.#morphs.has(nombre));
      if (presentes.length) this.#ojosVida[mirada] = presentes;
    }
    console.info(`[ControlFacial] Modo ${this.modo}: ${todas.size} malla(s), ${this.#morphs.size} morphs` +
      (this.modo === 'ARKIT_HYBRID' ? `, ${this.#arkit.length}/52 ARKit` : '') +
      `, huesos faciales: ${this.huesosFaciales.length} (no se escriben).`);

    this.#avisarBlendshapesFaltantes();
    this.#instalarAyudas();
  }

  /**
   * Cambia de expresión. Solo fija el objetivo: el cambio visible ocurre poco a
   * poco en update(), para que el rostro nunca salte.
   *
   * @param {string} [nombre] Clave de EXPRESIONES. Si no existe, usa neutral.
   */
  setExpresion(nombre = 'neutral') {
    const clave = Object.hasOwn(EXPRESIONES, nombre) ? nombre : 'neutral';
    if (clave !== nombre) {
      console.warn(`[ControlFacial] Expresión desconocida: "${nombre}". Se usa neutral.`);
    }
    this.expresion = clave;

    const { rostro, cabeza = null, postura = {} } = EXPRESIONES[clave];
    this.#posturaExpresion = Object.fromEntries(Object.entries(postura).map(([parte, grados]) => [parte, grados * GRADOS]));
    this.#rostroExpresion = rostro;
    this.#gestoExpresion = cabeza;
    this.#aplicarObjetivos();
  }

  /** Alias retrocompatible de setExpresion (v78): solo la cara, con los canales no manuales en reposo. */
  aplicarExpresion(nombre) {
    this.aplicarNoManual({ expresion: nombre });
  }

  /**
   * v78 · Expresión y marcadores no manuales de una seña: postura del torso, mirada y cabeza.
   * Como setExpresion, solo fija objetivos; el movimiento se interpola en afterMixer().
   *
   * @param {object} [canales]
   * @param {string|null} [canales.expresion] Clave de EXPRESIONES (null = neutral).
   * @param {string} [canales.postura] centro, giro_3D, giro_3I, inclinar_atras, inclinar_adelante.
   * @param {string} [canales.mirada] camara, locus_3D, locus_3I.
   * @param {string|null} [canales.cabeza] null, asentir, ladeo_duda, inclinar_adelante.
   */
  aplicarNoManual({ expresion = null, postura = 'centro', mirada = 'camara', cabeza = null } = {}) {
    const valido = (tabla, valor, porDefecto) => {
      if (valor === null || valor === undefined) return porDefecto;
      if (Object.hasOwn(NO_MANUALES[tabla], valor)) return valor;
      console.warn(`[ControlFacial] Valor no manual desconocido: ${tabla} = "${valor}".`);
      return porDefecto;
    };
    this.noManual = {
      postura: valido('postura', postura, 'centro'),
      mirada: valido('mirada', mirada, 'camara'),
      cabeza: valido('cabeza', cabeza, null),
    };
    this.setExpresion(expresion ?? 'neutral');
  }

  /** Une expresión y canales no manuales en los objetivos de morphs, postura y gestos. */
  #aplicarObjetivos() {
    const { postura, mirada, cabeza } = this.noManual;
    const extra = { ...NO_MANUALES.postura[postura] };
    const ojos = NO_MANUALES.mirada[mirada] ?? {};
    const cab = cabeza ? NO_MANUALES.cabeza[cabeza] ?? {} : {};
    for (const [parte, valor] of Object.entries({ cabezaGiro: ojos.cabezaGiro, ladeo: cab.ladeo, cabeza: cab.cabeza })) {
      if (valor) extra[parte] = combinar(extra[parte] ?? 0, valor);
    }
    for (const [parte, valor] of Object.entries(this.#postura)) {
      valor.objetivo = combinar(this.#posturaExpresion[parte] ?? 0, extra[parte] ?? 0);
    }

    if (this.modo === 'ARKIT_HYBRID') {
      // v79: receta ARKit de la expresión; la mirada del canal no manual se suma con los eyeLook*.
      // v80: objetivo = min(1, peso × INTENSIDAD_GLOBAL × escala). La mirada no se escala: es dirección.
      const pesos = this.objetivosArkit(this.expresion);
      for (const [nombre, peso] of Object.entries(PROYECTO_A_ARKIT[ojos.morph] ?? {})) {
        pesos[nombre] = Math.max(pesos[nombre] ?? 0, peso * ojos.peso);
      }
      for (const nombre of this.#arkit) this.#fijarObjetivoArkit(nombre, Math.min(1, Math.max(0, pesos[nombre] ?? 0)));
    } else {
      for (const morph of this.#morphs.values()) morph.objetivo = 0;
      const rostro = { ...this.#rostroExpresion };
      if (ojos.morph) rostro[ojos.morph] = Math.max(rostro[ojos.morph] ?? 0, ojos.peso);
      for (const [logico, intensidad] of Object.entries(rostro)) {
        for (const [nombreMorph, peso] of Object.entries(BLENDSHAPES[logico] ?? {})) {
          const morph = this.#morphs.get(nombreMorph);
          if (morph) morph.objetivo = Math.min(1, morph.objetivo + peso * intensidad);
        }
      }
    }

    const gestos = new Set([this.#gestoExpresion, cab.gesto].filter(Boolean));
    for (const [nombreGesto, gesto] of this.#gestos) {
      const activo = gestos.has(nombreGesto);
      // Si el gesto arranca desde cero, también empieza su ciclo desde cero.
      if (activo && gesto.amplitud < UMBRAL) gesto.fase = 0;
      gesto.objetivo = activo ? gesto.amplitudMaxima : 0;
    }
  }

  /** @param {number} delta Segundos desde el cuadro anterior. */
  afterMixer(delta) {
    this.#reloj += delta;
    if (this.modo === 'ARKIT_HYBRID') {
      this.#actualizarRostroArkit(delta);
    } else {
      this.#actualizarRostro(delta);
      this.#actualizarVida();
      this.#aplicarManual();
    }
    this.#actualizarPostura(delta);
    this.#actualizarCabeza(delta);
  }

  /** v64: el secuenciador avisa si el avatar espera señas (miradas de reojo) o seña. */
  setEnEspera(valor) {
    this.#enEspera = Boolean(valor);
    // v78: en ESPERA el cuerpo vuelve al centro, la mirada a la cámara y la cabeza a su sitio.
    if (this.#enEspera && (this.noManual.postura !== 'centro' || this.noManual.mirada !== 'camara' || this.noManual.cabeza)) {
      this.noManual = { postura: 'centro', mirada: 'camara', cabeza: null };
      this.#aplicarObjetivos();
    }
  }

  /** Parpadeo y miradas: se escriben encima del rostro, sin tocar sus objetivos. */
  #actualizarVida() {
    const t = this.#reloj;
    const azar = ([a, b]) => a + Math.random() * (b - a);

    // Parpadeo: cierra y abre en PARPADEO.dura con forma de campana.
    const p = this.#parpadeo;
    if (p.inicio < 0 && t >= p.proximo) {
      p.inicio = t;
      p.veces = Math.random() < PARPADEO.doble ? 2 : 1;
    }
    let cierre = 0;
    if (p.inicio >= 0) {
      const fase = (t - p.inicio) / PARPADEO.dura;
      if (fase >= p.veces) {
        p.inicio = -1;
        p.proximo = t + azar(PARPADEO.cada);
      } else {
        cierre = Math.sin(Math.PI * (fase % 1));
      }
    }
    for (const nombre of ['parpado_izq_cerrado', 'parpado_der_cerrado']) {
      const morph = this.#morphs.get(nombre);
      if (!morph) continue;
      if (cierre > 0 || this.#parpadosTocados) {
        const valor = Math.max(morph.actual, cierre);
        for (const [malla, indice] of morph.destinos) malla.morphTargetInfluences[indice] = valor;
      }
    }
    this.#parpadosTocados = cierre > 0;

    // Miradas de reojo mientras espera: los ojos van a un lado y vuelven.
    const m = this.#mirada;
    let mirar = null;
    if (this.#enEspera && this.expresion === 'neutral') {
      if (t >= m.proximo) {
        const opciones = ['mirada_izq', 'mirada_der', 'mirada_abajo'].filter((n) => this.#morphs.has(n));
        m.morph = opciones[Math.floor(Math.random() * opciones.length)] ?? null;
        m.hasta = t + azar(MIRADAS.dura);
        m.proximo = m.hasta + azar(MIRADAS.cada);
      }
      if (t < m.hasta && m.morph) mirar = m.morph;
    } else {
      m.hasta = 0;
    }
    for (const nombre of ['mirada_izq', 'mirada_der', 'mirada_abajo']) {
      const morph = this.#morphs.get(nombre);
      if (!morph) continue;
      const objetivo = nombre === mirar ? MIRADAS.intensidad : 0;
      // Se mueve con su propio suavizado, sin pisar una mirada que pida la expresión.
      morph.vida = THREE.MathUtils.lerp(morph.vida ?? 0, objetivo, 0.12);
      if (morph.vida < UMBRAL) morph.vida = 0;
      if (morph.vida > 0 || morph.vidaAntes > 0) {
        const valor = Math.max(morph.actual, morph.vida);
        for (const [malla, indice] of morph.destinos) malla.morphTargetInfluences[indice] = valor;
      }
      morph.vidaAntes = morph.vida;
    }
  }

  /**
   * Deshace el gesto de cabeza después de dibujar. Si el clip no anima la
   * cabeza, nadie reescribe ese hueso y el giro se acumularía cuadro a cuadro.
   */
  afterRender() {
    if (this.#cabezaModificada) {
      this.#cabeza.quaternion.copy(this.#rotacionBase);
      this.#cabezaModificada = false;
    }
    // La postura también se deshace: el próximo cuadro parte otra vez del clip.
    for (const [hueso, base] of this.#basesPostura) hueso.quaternion.copy(base);
    this.#basesPostura.clear();
  }

  /** Inclinación sostenida (v61): se suma a la pose del clip, hueso por hueso. */
  #actualizarPostura(delta) {
    const factor = 1 - Math.exp(-VELOCIDAD_POSTURA * delta);
    for (const valor of Object.values(this.#postura)) {
      valor.actual = THREE.MathUtils.lerp(valor.actual, valor.objetivo, factor);
      if (Math.abs(valor.actual - valor.objetivo) < UMBRAL * GRADOS) valor.actual = valor.objetivo;
    }
    // v64: respiración, una onda lenta que el pecho sigue siempre.
    const onda = Math.sin((2 * Math.PI * this.#reloj) / RESPIRACION.periodo);
    const extra = { columna: -RESPIRACION.columna * GRADOS * onda, cuello: -RESPIRACION.cuello * GRADOS * onda };

    this.modelo.getWorldQuaternion(this.#qModelo);
    // De la cadera hacia arriba: cada hueso usa su orientación ya inclinada.
    for (const [parte, nombreHueso, eje, peso] of REPARTO_POSTURA) {
      const hueso = this.#huesosPostura[nombreHueso];
      const angulo = (this.#postura[parte].actual + (extra[parte] ?? 0)) * peso;
      if (!hueso || angulo === 0) continue;
      if (!this.#basesPostura.has(hueso)) this.#basesPostura.set(hueso, hueso.quaternion.clone());
      // Igual que en los gestos: el eje del avatar se lleva al espacio del hueso.
      hueso.getWorldQuaternion(this.#qHueso).invert();
      this.#ejePostura.set(...eje).applyQuaternion(this.#qModelo).applyQuaternion(this.#qHueso).normalize();
      this.#qPostura.setFromAxisAngle(this.#ejePostura, angulo);
      hueso.quaternion.multiply(this.#qPostura);
      hueso.updateMatrixWorld(true);
    }
  }

  #actualizarRostro(delta) {
    // El lerp clásico con un factor fijo iría más rápido a 144 Hz que a 60 Hz.
    // Este factor depende del tiempo y da la misma velocidad en cualquier pantalla.
    const factor = 1 - Math.exp(-VELOCIDAD_ROSTRO * delta);

    for (const morph of this.#morphs.values()) {
      if (morph.actual === morph.objetivo) continue;

      morph.actual = THREE.MathUtils.lerp(morph.actual, morph.objetivo, factor);
      if (Math.abs(morph.actual - morph.objetivo) < UMBRAL) morph.actual = morph.objetivo;

      for (const [malla, indice] of morph.destinos) {
        malla.morphTargetInfluences[indice] = morph.actual;
      }
    }
  }

  #actualizarCabeza(delta) {
    if (!this.#cabeza) return;

    const factor = 1 - Math.exp(-VELOCIDAD_CABEZA * delta);
    let hayGesto = false;

    for (const gesto of this.#gestos.values()) {
      gesto.amplitud = THREE.MathUtils.lerp(gesto.amplitud, gesto.objetivo, factor);
      if (Math.abs(gesto.amplitud - gesto.objetivo) < UMBRAL) gesto.amplitud = gesto.objetivo;
      gesto.fase += delta;
      if (gesto.amplitud > 0) hayGesto = true;
    }

    if (!hayGesto) return;

    this.#rotacionBase.copy(this.#cabeza.quaternion);
    this.#cabezaModificada = true;

    this.modelo.getWorldQuaternion(this.#qModelo);
    this.#cabeza.getWorldQuaternion(this.#qCabeza).invert();

    for (const gesto of this.#gestos.values()) {
      if (gesto.amplitud === 0) continue;

      // Los huesos tienen ejes locales arbitrarios. Se parte del eje del avatar
      // y se traduce al espacio del hueso para que asentir siempre sea asentir.
      this.#ejeMundo.copy(gesto.eje).applyQuaternion(this.#qModelo).applyQuaternion(this.#qCabeza);
      let angulo = gesto.amplitud * Math.sin(2 * Math.PI * gesto.frecuencia * gesto.fase);
      // v79: en ARKIT_HYBRID el "no" se amortigua (cada vaivén menor), como una cabeza real.
      if (this.modo === 'ARKIT_HYBRID' && gesto.amortiguacion) angulo *= Math.exp(-gesto.amortiguacion * gesto.fase);
      this.#qGesto.setFromAxisAngle(this.#ejeMundo.normalize(), angulo);
      this.#cabeza.quaternion.multiply(this.#qGesto);
    }
  }

  /* ----- v79 · ARKIT_HYBRID ---------------------------------------------- */

  /**
   * Pesos ARKit calibrados de una expresión (sin INTENSIDAD_GLOBAL): su receta de RECETAS_ARKIT o,
   * si no tiene, la traducción de su receta antigua (EXPRESIONES → BLENDSHAPES → PROYECTO_A_ARKIT).
   * Pasan siempre por calibrarReceta() (topes, mínimos y asimetría).
   */
  recetaArkit(nombre) {
    return this.#calibrada(nombre).pesos;
  }

  /** Multiplicador propio de la receta ("escala", 1 si no tiene). */
  escalaArkit(nombre) {
    return this.#calibrada(nombre).escala;
  }

  /** Lo que de verdad reciben los morphs: min(1, peso × INTENSIDAD_GLOBAL × escala), sin pasar el tope de LIMITES_ARKIT. */
  objetivosArkit(nombre) {
    const { pesos, escala } = this.#calibrada(nombre);
    return Object.fromEntries(Object.entries(pesos).map(([k, v]) => [k, _limitar(k, Math.min(1, v * INTENSIDAD_GLOBAL * escala))]));
  }

  #calibrada(nombre) {
    if (!this.#recetasCalibradas.has(nombre)) {
      let receta = RECETAS_ARKIT[nombre];
      if (!Object.hasOwn(RECETAS_ARKIT, nombre)) {
        receta = {};
        for (const [logico, intensidad] of Object.entries(EXPRESIONES[nombre]?.rostro ?? {})) {
          for (const [morph, peso] of Object.entries(BLENDSHAPES[logico] ?? {})) {
            for (const [arkit, factor] of Object.entries(PROYECTO_A_ARKIT[morph] ?? {})) {
              receta[arkit] = Math.min(1, (receta[arkit] ?? 0) + factor * peso * intensidad);
            }
          }
        }
      }
      this.#recetasCalibradas.set(nombre, calibrarReceta(receta));
    }
    return this.#recetasCalibradas.get(nombre);
  }

  /** Nuevo objetivo de un morph ARKit con su envolvente (adelanto arriba, retraso abajo, regreso lento). */
  #fijarObjetivoArkit(nombre, objetivo) {
    const morph = this.#morphs.get(nombre);
    if (morph.objetivo === objetivo) return;
    let env;
    if (objetivo === 0) env = ENVOLVENTE.regreso;
    else env = ZONA_SUPERIOR.test(nombre) ? ENVOLVENTE.superior : ENVOLVENTE.inferior;
    Object.assign(morph, { desde: morph.actual, objetivo, inicio: this.#reloj, env });
  }

  /** Avanza las envolventes, el parpadeo y las miradas, y escribe los 52 morphs en una sola pasada. */
  #actualizarRostroArkit(delta) {
    const t = this.#reloj;
    for (const nombre of this.#arkit) {
      const morph = this.#morphs.get(nombre);
      if (!morph.env) continue;
      const { retraso, dura, curva } = morph.env;
      const k = (t - morph.inicio - retraso) / dura;
      if (k <= 0) continue;
      if (k >= 1) {
        morph.actual = morph.objetivo;
        morph.env = null;
      } else {
        morph.actual = morph.desde + (morph.objetivo - morph.desde) * CURVAS[curva](k);
      }
    }

    const azar = ([a, b]) => a + Math.random() * (b - a);
    const encima = new Map(); // morph → valor de la capa de vida (se toma el mayor)
    const subir = (nombre, valor) => {
      if (valor > (encima.get(nombre) ?? 0)) encima.set(nombre, valor);
    };

    // Parpadeo: sube en 65 ms y baja en 140 ms. Con los ojos muy abiertos se pospone.
    const p = this.#parpadeoArkit;
    if (p.inicio < 0 && t >= p.proximo) {
      const abiertos = Math.max(this.#morphs.get('eyeWideLeft')?.actual ?? 0, this.#morphs.get('eyeWideRight')?.actual ?? 0);
      if (abiertos > PARPADEO_ARKIT.inhibeConEyeWide) p.proximo = t + 0.4;
      else p.inicio = t;
    }
    if (p.inicio >= 0) {
      const e = t - p.inicio;
      const { cierra, abre } = PARPADEO_ARKIT;
      let cierre = 0;
      if (e < cierra) cierre = CURVAS.easeInOutQuad(e / cierra);
      else if (e < cierra + abre) cierre = 1 - CURVAS.easeInOutQuad((e - cierra) / abre);
      else {
        p.inicio = -1;
        p.proximo = t + azar(PARPADEO_ARKIT.cada);
      }
      subir('eyeBlinkLeft', cierre);
      subir('eyeBlinkRight', cierre);
    }

    // Miradas de reojo mientras espera, con cara neutral (mismas reglas que en LEGACY).
    const m = this.#mirada;
    let mirar = null;
    if (this.#enEspera && this.expresion === 'neutral') {
      if (t >= m.proximo) {
        const opciones = Object.keys(this.#ojosVida);
        m.morph = opciones[Math.floor(Math.random() * opciones.length)] ?? null;
        m.hasta = t + azar(MIRADAS.dura);
        m.proximo = m.hasta + azar(MIRADAS.cada);
      }
      if (t < m.hasta && m.morph) mirar = m.morph;
    } else {
      m.hasta = 0;
    }
    const suave = 1 - Math.exp(-8 * delta);
    for (const [mirada, pares] of Object.entries(this.#ojosVida)) {
      for (const [nombre, factor] of pares) {
        const morph = this.#morphs.get(nombre);
        const objetivo = mirada === mirar ? MIRADAS.intensidad * factor : 0;
        morph.vida = THREE.MathUtils.lerp(morph.vida ?? 0, objetivo, suave);
        if (morph.vida < UMBRAL) morph.vida = 0;
        subir(nombre, morph.vida);
      }
    }

    // Escritura única: rostro, capa de vida y pruebas manuales de la consola.
    for (const nombre of this.#arkit) {
      const morph = this.#morphs.get(nombre);
      let valor = Math.max(morph.actual, encima.get(nombre) ?? 0);
      if (this.#manual.has(nombre)) valor = this.#manual.get(nombre);
      if (valor === morph.escrito) continue;
      morph.escrito = valor;
      for (const [malla, indice] of morph.destinos) malla.morphTargetInfluences[indice] = valor;
    }
    for (const [nombre, valor] of this.#manual) {           // morphs que no son ARKit (los 35 del proyecto)
      if (this.#arkit.includes(nombre)) continue;
      for (const [malla, indice] of this.#morphs.get(nombre).destinos) malla.morphTargetInfluences[indice] = valor;
    }
  }

  /** LEGACY: las pruebas de la consola se escriben encima de todo. */
  #aplicarManual() {
    for (const [nombre, valor] of this.#manual) {
      for (const [malla, indice] of this.#morphs.get(nombre).destinos) malla.morphTargetInfluences[indice] = valor;
    }
  }

  /* ----- v79 · Ayudas de calibración para la consola (F12) ----------------- */

  /**
   * Fija un blendshape a mano encima de todo, para calibrar.
   *   probarBlendshape()                 lista los morphs y su valor actual
   *   probarBlendshape('jawOpen', 0.6)   lo deja fijo en 0,6
   *   probarBlendshape('jawOpen')        dice su valor
   *   probarBlendshape('jawOpen', null)  lo suelta; probarBlendshape(null) suelta todos
   */
  probarBlendshape(nombre, valor) {
    if (nombre === undefined) {
      const tabla = Object.fromEntries([...this.#morphs].map(([n, m]) => [n, {
        arkit: this.#arkit.includes(n), actual: +(m.actual ?? 0).toFixed(3), manual: this.#manual.get(n) ?? '' }]));
      console.table(tabla);
      return Object.keys(tabla);
    }
    if (nombre === null) {
      const sueltos = [...this.#manual.keys()];
      this.#manual.clear();
      for (const n of sueltos) this.#soltar(n);
      return sueltos;
    }
    if (!this.#morphs.has(nombre)) {
      console.warn(`[ControlFacial] No existe el blendshape "${nombre}". Usa probarBlendshape() para ver la lista.`);
      return undefined;
    }
    if (valor === undefined) return this.#manual.get(nombre) ?? this.#morphs.get(nombre).actual;
    if (valor === null) {
      this.#manual.delete(nombre);
      this.#soltar(nombre);
      return null;
    }
    const v = Math.min(1, Math.max(0, Number(valor) || 0));
    this.#manual.set(nombre, v);
    return v;
  }

  /** Devuelve el morph a lo que dice el rostro después de una prueba manual. */
  #soltar(nombre) {
    const morph = this.#morphs.get(nombre);
    if (!morph) return;
    morph.escrito = -1; // obliga a reescribirlo en la próxima pasada ARKIT
    for (const [malla, indice] of morph.destinos) malla.morphTargetInfluences[indice] = morph.actual ?? 0;
  }

  /**
   * Pone una expresión (y, si se quiere, canales no manuales) y muestra sus pesos.
   *   probarExpresion()                                  lista las expresiones
   *   probarExpresion('pregunta_si_no')
   *   probarExpresion('negar', { mirada: 'locus_3D', postura: 'giro_3D' })
   */
  probarExpresion(nombre, canales = {}) {
    if (nombre === undefined) {
      const tabla = Object.fromEntries(Object.keys(EXPRESIONES).map((n) => [n, {
        receta: this.modo !== 'ARKIT_HYBRID' ? 'legacy' : Object.hasOwn(RECETAS_ARKIT, n) ? 'ARKit' : 'traducida',
        escala: this.modo === 'ARKIT_HYBRID' ? this.escalaArkit(n) : '',
        cabeza: EXPRESIONES[n].cabeza ?? '', postura: EXPRESIONES[n].postura ? JSON.stringify(EXPRESIONES[n].postura) : '' }]));
      console.table(tabla);
      return Object.keys(tabla);
    }
    if (!Object.hasOwn(EXPRESIONES, nombre)) {
      console.warn(`[ControlFacial] No existe la expresión "${nombre}". Usa probarExpresion() para ver la lista.`);
      return undefined;
    }
    this.probarBlendshape(null);
    this.aplicarNoManual({ ...canales, expresion: nombre });
    const pesos = this.modo === 'ARKIT_HYBRID' ? this.recetaArkit(nombre) : EXPRESIONES[nombre].rostro;
    if (this.modo === 'ARKIT_HYBRID') {
      // v80: peso de la receta y lo que recibe el morph después de INTENSIDAD_GLOBAL × escala.
      const finales = this.objetivosArkit(nombre);
      console.info(`[ControlFacial] ${nombre}: INTENSIDAD_GLOBAL ${INTENSIDAD_GLOBAL} × escala ${this.escalaArkit(nombre)}`);
      console.table(Object.fromEntries(Object.entries(pesos).map(([k, v]) => [k, { peso: +v.toFixed(3), final: +finales[k].toFixed(3) }])));
    } else {
      console.table(Object.fromEntries(Object.entries(pesos).map(([k, v]) => [k, { peso: +v.toFixed(3) }])));
    }
    return pesos;
  }

  #instalarAyudas() {
    if (typeof window === 'undefined') return;
    window.controlFacial = this;
    window.probarBlendshape = (nombre, valor) => this.probarBlendshape(nombre, valor);
    window.probarExpresion = (nombre, canales) => this.probarExpresion(nombre, canales);
  }

  #avisarBlendshapesFaltantes() {
    if (this.modo === 'ARKIT_HYBRID') {
      const faltan = ARKIT_52.filter((nombre) => !this.#morphs.has(nombre));
      if (faltan.length > 0) console.warn('[ControlFacial] Faltan blendshapes ARKit:', faltan);
      return;
    }
    const faltantes = Object.values(BLENDSHAPES)
      .flatMap((pesos) => Object.keys(pesos))
      .filter((nombre) => !this.#morphs.has(nombre));

    if (faltantes.length > 0) {
      console.warn('[ControlFacial] El modelo no tiene estos blendshapes:', faltantes);
    }
  }
}
