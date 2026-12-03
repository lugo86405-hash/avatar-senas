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
 */

import * as THREE from 'three';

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
  negar: { eje: [0, 1, 0], amplitud: 0.2, frecuencia: 1.9 },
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
  sorpresa: { rostro: { cejas_arriba: 1, ojos_abiertos: 0.9, boca_fruncida: 0.9 }, postura: { columna: -4, cabeza: -4 } },
  tristeza: { rostro: { cejas_centro_arriba: 1, ojos_tristes: 0.8, boca_triste: 0.9 }, postura: { cuello: 3, cabeza: 7 } },
  ruego: { rostro: { cejas_centro_arriba: 0.8, ojos_entrecerrados: 0.6, boca_apretada: 0.3, sonrisa: 0.15 }, postura: { columna: 3, ladeo: 5 } }, // petición (POR_FAVOR, PERMISO); v59 según el video
  enojo: { rostro: { cejas_abajo: 1, ojos_enojo: 1, boca_apretada: 0.9 }, postura: { columna: 2, cabeza: 3 } },
  duda: { rostro: { ceja_izq_arriba: 1, boca_lado: 1 }, postura: { ladeo: -5 } },
  guino: { rostro: { guino: 1, sonrisa: 0.8 } },
  risa: { rostro: { ojos_felices: 1, sonrisa_abierta: 1, cejas_arriba: 0.3 }, postura: { cabeza: -4 } },
  asco: { rostro: { nariz_arrugada: 1, cejas_abajo: 0.6, labio_sup_arriba: 0.5 }, postura: { columna: -3, cabeza: -2 } },
  // Rasgos no manuales frecuentes en lengua de señas.
  pregunta_si_no: { rostro: { cejas_arriba: 1, ojos_abiertos: 0.5 }, postura: { columna: 5, cuello: 3, cabeza: 3 } },   // cejas arriba
  pregunta_abierta: { rostro: { ceno: 1, cejas_abajo: 0.5, ojos_entrecerrados: 0.3 }, postura: { columna: 3, ladeo: 4 } }, // ceño
  mejillas_infladas: { rostro: { mejillas_infladas: 1 } },
  mejillas_hundidas: { rostro: { mejillas_hundidas: 1 } },
  labios_fruncidos: { rostro: { labios_fruncidos: 1 } },
  lengua_fuera: { rostro: { lengua_fuera: 1 } },
  // v58 · Rostro del intérprete real (video "Vocabulario Básico 2", Fundesor).
  // El ceño de pregunta_abierta acompaña toda la pregunta; sobre la seña
  // interrogativa misma la boca también se mueve:
  pregunta_wh: { rostro: { ceno: 1, cejas_abajo: 0.5, ojos_entrecerrados: 0.3, boca_triste: 1, boca_apretada: 0.35 }, postura: { columna: 3 } }, // ¿dónde?, ¿cómo?, ¿por qué?, ¿quién?: comisuras abajo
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
  constructor({ mallas, cabeza = null, modelo, huesos = {} }) {
    this.modelo = modelo;
    this.#cabeza = cabeza;
    this.#huesosPostura = { ...huesos, cabeza };

    // Un modelo con varios materiales llega dividido en varias mallas. Cada
    // morph se registra en todas, porque si una parte no recibe el valor, la
    // cara se abre por las uniones entre materiales.
    for (const malla of mallas) {
      for (const [nombre, indice] of Object.entries(malla.morphTargetDictionary)) {
        if (!this.#morphs.has(nombre)) {
          this.#morphs.set(nombre, { actual: 0, objetivo: 0, destinos: [] });
        }
        this.#morphs.get(nombre).destinos.push([malla, indice]);
      }
    }

    for (const [nombre, { eje, amplitud, frecuencia }] of Object.entries(GESTOS_CABEZA)) {
      this.#gestos.set(nombre, {
        eje: new THREE.Vector3(...eje).normalize(),
        amplitudMaxima: amplitud,
        frecuencia,
        amplitud: 0,
        objetivo: 0,
        fase: 0,
      });
    }

    this.#avisarBlendshapesFaltantes();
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

    for (const morph of this.#morphs.values()) morph.objetivo = 0;
    const rostro = { ...this.#rostroExpresion };
    if (ojos.morph) rostro[ojos.morph] = Math.max(rostro[ojos.morph] ?? 0, ojos.peso);
    for (const [logico, intensidad] of Object.entries(rostro)) {
      for (const [nombreMorph, peso] of Object.entries(BLENDSHAPES[logico] ?? {})) {
        const morph = this.#morphs.get(nombreMorph);
        if (morph) morph.objetivo = Math.min(1, morph.objetivo + peso * intensidad);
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
    this.#actualizarRostro(delta);
    this.#actualizarVida();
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
      const angulo = gesto.amplitud * Math.sin(2 * Math.PI * gesto.frecuencia * gesto.fase);
      this.#qGesto.setFromAxisAngle(this.#ejeMundo.normalize(), angulo);
      this.#cabeza.quaternion.multiply(this.#qGesto);
    }
  }

  #avisarBlendshapesFaltantes() {
    const faltantes = Object.values(BLENDSHAPES)
      .flatMap((pesos) => Object.keys(pesos))
      .filter((nombre) => !this.#morphs.has(nombre));

    if (faltantes.length > 0) {
      console.warn('[ControlFacial] El modelo no tiene estos blendshapes:', faltantes);
    }
  }
}
