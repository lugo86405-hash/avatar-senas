"""Puente LSC · Rig híbrido de Adam: huesos + 52 blendshapes estándar de Apple ARKit.

Uso (desde ~/Descargas/Modulo3d):
    blender --background --python scripts/generar_arkit_adam.py
    blender --background --python scripts/generar_arkit_adam.py -- --modo huesos
    blender --background --python scripts/generar_arkit_adam.py -- --referencia ruta/headbox.glb
    blender --background --python scripts/generar_arkit_adam.py -- --solo-revisar

Qué hace:
  1. Copia el .glb maestro a <maestro>.bak-arkit (solo la primera vez: nunca pisa el respaldo).
     Lo importa en una escena vacía y muestra sus mallas, sus shape keys y sus huesos faciales.
  2. Añade a la malla las 52 shape keys de ARKit (las 35 del proyecto se conservan):
       --modo auto (por defecto): las 52 esculpidas por Microsoft en el Rocketbox original
           (Business_Male_03_facial.fbx). Es la misma malla que Adam, así que se copian vértice a vértice.
           Si a la fuente le falta alguna, esa se hornea desde los huesos.
       --modo huesos: Pose-to-ShapeKey. Posa los 28 huesos faciales del Rocketbox original con
           amplitudes calibradas y simetría izquierda/derecha, evalúa la malla deformada
           (evaluated_depsgraph_get), guarda el desplazamiento y devuelve los huesos al reposo
           (matrix_basis = Identity). El maestro de Adam no tiene huesos faciales (sus pesos se
           pasaron a Head en rb_rig.py), por eso se hornea en el original y se transfiere.
       --referencia ruta.glb|.fbx: otra malla con ARKit ya esculpido. Si tiene la misma topología se
           copia vértice a vértice; si no, se usa el modificador Surface Deform.
  3. Exporta sin tocar el Armature (sin renombrar, sin borrar huesos, sin aplicar transformaciones):
     export_format='GLB', export_morph=True, export_apply=False, export_def_bones=False.
     Primero escribe un archivo temporal y lo verifica; solo si pasa la verificación reemplaza el
     maestro:
       (a) mismos huesos (nombres y cantidad) y misma pose de reposo y matrices de enlace que el
           original: así los 1.492 clips siguen funcionando;
       (b) las 52 shape keys ARKit presentes y con vértices desplazados respecto a Basis;
       (c) las 35 shape keys del proyecto y la animación Reposo siguen ahí.

Requiere Blender 4.2 o superior (probado con 5.2 LTS). Licencia del modelo: Microsoft Rocketbox (MIT).
"""
import argparse
import json
import math
import os
import shutil
import struct
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector, kdtree

AQUI = os.path.dirname(os.path.abspath(__file__))

# ---------------------------------------------------------------------------------------------
# Las 52 claves de ARKit, en el orden de Apple
# ---------------------------------------------------------------------------------------------
ARKIT = [
    'browInnerUp', 'browDownLeft', 'browDownRight', 'browOuterUpLeft', 'browOuterUpRight',
    'eyeBlinkLeft', 'eyeBlinkRight', 'eyeLookDownLeft', 'eyeLookDownRight', 'eyeLookInLeft', 'eyeLookInRight',
    'eyeLookOutLeft', 'eyeLookOutRight', 'eyeLookUpLeft', 'eyeLookUpRight', 'eyeSquintLeft', 'eyeSquintRight',
    'eyeWideLeft', 'eyeWideRight',
    'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight', 'noseSneerLeft', 'noseSneerRight',
    'jawForward', 'jawLeft', 'jawRight', 'jawOpen',
    'mouthClose', 'mouthFunnel', 'mouthPucker', 'mouthLeft', 'mouthRight', 'mouthSmileLeft', 'mouthSmileRight',
    'mouthFrownLeft', 'mouthFrownRight', 'mouthDimpleLeft', 'mouthDimpleRight', 'mouthStretchLeft',
    'mouthStretchRight', 'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower', 'mouthShrugUpper',
    'mouthPressLeft', 'mouthPressRight', 'mouthLowerDownLeft', 'mouthLowerDownRight', 'mouthUpperUpLeft',
    'mouthUpperUpRight', 'tongueOut',
]
assert len(ARKIT) == 52 and len(set(ARKIT)) == 52

# Las 35 del proyecto (control-facial.js): deben seguir en el maestro después de exportar.
PROYECTO = [
    'ceja_int_izq', 'ceja_int_der', 'ceja_ext_izq', 'ceja_ext_der', 'ceja_baja_izq', 'ceja_baja_der', 'ceno',
    'parpado_izq_cerrado', 'parpado_der_cerrado', 'ojo_abierto_izq', 'ojo_abierto_der', 'ojo_entrecerrado_izq',
    'ojo_entrecerrado_der', 'nariz_arrugada', 'mejilla_inflada_izq', 'mejilla_inflada_der', 'mejillas_hundidas',
    'mandibula_abierta', 'sonrisa_izq', 'sonrisa_der', 'boca_triste_izq', 'boca_triste_der', 'labios_fruncidos',
    'labios_o', 'labios_apretados', 'labio_sup_arriba', 'labio_inf_abajo', 'boca_izq', 'boca_der',
    'labios_estirados', 'lengua_fuera', 'mirada_izq', 'mirada_der', 'mirada_arriba', 'mirada_abajo',
]

# Los 28 huesos faciales del esqueleto Biped de Rocketbox (todos cuelgan de "Bip01 Head").
HUESOS_FACIALES = [
    'LInnerEyebrow', 'RInnerEyebrow', 'MMiddleEyebrow', 'LOuterEyebrow', 'ROuterEyebrow',
    'LEyeBlinkTop', 'REyeBlinkTop', 'LEyeBlinkBottom', 'REyeBlinkBottom', 'LEye', 'REye',
    'LCheek', 'RCheek', 'MNose', 'LCaninus', 'RCaninus', 'LMasseter', 'RMasseter',
    'MUpperLip', 'LUpperlip', 'RUpperlip', 'MBottomLip', 'LMouthBottom', 'RMouthBottom',
    'LMouthCorner', 'RMouthCorner', 'MJaw', 'MTongue',
]
PREFIJO_RB = 'Bip01 '

CANDIDATOS_MAESTRO = [
    '../avatar-senas-modulo2/avatar-senas/avatares/adam/avatar.glb',   # desde Modulo3d/scripts
    '../avatares/adam/avatar.glb',                                     # desde el repositorio avatar-senas/scripts
]
CANDIDATOS_FUENTE = [
    '../rocketbox/Business_Male_03/Export/Business_Male_03_facial.fbx',
    '../../rocketbox/Business_Male_03/Export/Business_Male_03_facial.fbx',
]
TOLERANCIA_MISMA_MALLA = 1e-4   # metros: dos vértices en el mismo sitio son el mismo vértice
MINIMO_DESPLAZAMIENTO = 1e-5    # metros: una shape key que mueve menos que esto se considera vacía


# ---------------------------------------------------------------------------------------------
# Poses para Pose-to-ShapeKey
#
# Ejes del mundo de Blender para Rocketbox: +X = izquierda del avatar, -Y = adelante, +Z = arriba.
# Cada clave es una lista de (hueso, desplazamiento_m, (eje, grados), pivote). Los movimientos van
# en el espacio del mundo, alrededor del pivote (por defecto, la cabeza del hueso), para no depender
# de los ejes locales de cada hueso, y son absolutos: un hueso no hereda el movimiento de su padre.
# Se escriben para el lado izquierdo; "espejo" crea el derecho:
# cambia L <-> R, invierte X en los desplazamientos e invierte los giros alrededor de Y y Z.
# ---------------------------------------------------------------------------------------------
def _m(hueso, mover=(0, 0, 0), girar=None, pivote=None):
    return (hueso, mover, girar, pivote)


# Desplazamientos en metros. Los de traslación se ajustaron por mínimos cuadrados a las 52 claves que
# Microsoft esculpió para este mismo personaje (salvo el giro de los ojos, todas resultan ser
# traslaciones de estos 28 huesos), redondeados a 0,1 mm y hechos simétricos.
POSES_IZQ = {
    'browDownLeft': [_m('LOuterEyebrow', (0, 0, -0.0047)), _m('LInnerEyebrow', (0, 0, -0.0045))],
    'browOuterUpLeft': [_m('LOuterEyebrow', (0, 0, 0.0058))],
    'eyeBlinkLeft': [_m('LEyeBlinkTop', (0, 0, -0.012))],
    'eyeSquintLeft': [_m('LEyeBlinkBottom', (-0.0001, 0.0006, 0.0071)), _m('LEyeBlinkTop', (-0.0001, 0.0003, -0.0009))],
    'eyeWideLeft': [_m('LEyeBlinkTop', (0.0001, -0.0002, 0.0023))],
    'cheekSquintLeft': [_m('LCheek', (0, 0.0001, 0.0141))],
    'noseSneerLeft': [_m('LCaninus', (0, 0.0001, 0.0154)), _m('LCheek', (0, 0.0001, 0.0077)), 
                    _m('LInnerEyebrow', (0, 0, -0.0016))],
    'jawLeft': [_m('LMouthBottom', (0.0061, -0.0009, 0)), _m('MBottomLip', (0.0061, -0.0009, 0)), 
                    _m('MJaw', (0.0061, -0.0009, 0)), _m('MTongue', (0.0061, -0.0009, 0)), 
                    _m('RMouthBottom', (0.0061, -0.0009, 0)), _m('LMasseter', (0.0061, 0, 0)), 
                    _m('LMouthCorner', (0.0061, -0.0007, 0))],
    'mouthLeft': [_m('LCaninus', (0.0053, 0, 0.0059)), _m('LMouthCorner', (0.0053, 0, 0.0059)), 
                    _m('LUpperlip', (0.0053, 0, 0.0025)), _m('LMouthBottom', (0.0053, 0, 0)), 
                    _m('MBottomLip', (0.0053, 0, 0)), _m('MUpperLip', (0.0053, 0, 0)), 
                    _m('RCaninus', (0.0053, 0, 0)), _m('RMouthBottom', (0.0053, 0, 0)), 
                    _m('RMouthCorner', (0.0053, 0, 0)), _m('RUpperlip', (0.0053, 0, 0)), 
                    _m('LCheek', (0.003, 0, 0.0019)), _m('LMasseter', (0.0014, 0, 0)), 
                    _m('RCheek', (0.001, 0, 0))],
    'mouthSmileLeft': [_m('LCaninus', (0.0064, 0.0001, 0.0077)), _m('LMouthCorner', (0.0033, 0, 0.0051)), 
                    _m('LUpperlip', (0.0036, 0, 0.0044)), _m('LCheek', (0, 0, 0.0055)), 
                    _m('LMouthBottom', (0.0038, 0, 0.0028)), _m('LMasseter', (-0.0012, 0, 0.0005))],
    'mouthFrownLeft': [_m('LCaninus', (0, -0.0001, -0.0074)), _m('LMouthCorner', (0, -0.0001, -0.0074))],
    'mouthDimpleLeft': [_m('LCaninus', (0.01, 0, 0.0027)), _m('LMouthCorner', (0.0058, 0, 0.0027))],
    'mouthStretchLeft': [_m('LMouthCorner', (0.0061, 0, -0.0046)), _m('LMasseter', (0.0048, 0, 0)), 
                    _m('LMouthBottom', (0.0044, 0, 0))],
    'mouthPressLeft': [_m('LCaninus', (0, -0.0022, 0.0064)), _m('LMouthCorner', (0, -0.0022, 0.0064)), 
                    _m('LMouthBottom', (0, 0, 0.0041)), _m('LUpperlip', (0, 0, 0.0029))],
    'mouthLowerDownLeft': [_m('LMouthBottom', (0, -0.0001, -0.0077)), _m('MBottomLip', (0, 0, -0.0024))],
    'mouthUpperUpLeft': [_m('LUpperlip', (0, 0.0001, 0.0076)), _m('MUpperLip', (0, 0, 0.0034)), _m('LCheek', (0, 0, 0.0027))],
    # Los ojos giran alrededor de su centro: una traslación no reproduce el globo ocular.
    'eyeLookDownLeft': [_m('LEye', girar=('X', 11)), _m('LEyeBlinkTop', girar=('X', 5), pivote='LEye')],
    'eyeLookUpLeft': [_m('LEye', girar=('X', -8)), _m('LEyeBlinkTop', girar=('X', -3), pivote='LEye')],
    'eyeLookInLeft': [_m('LEye', girar=('Z', -19))],
    'eyeLookOutLeft': [_m('LEye', girar=('Z', 22))],
}
POSES_CENTRO = {   # simétricas: promedio de la pose y su espejo
    'browInnerUp': [_m('MMiddleEyebrow', (0, 0.0001, 0.0142)), _m('LInnerEyebrow', (0, 0, 0.0052)), 
                    _m('RInnerEyebrow', (0, 0, 0.0052))],
    'cheekPuff': [_m('LMasseter', (0.0116, -0.012, 0.0001)), _m('RMasseter', (-0.0116, -0.012, 0.0001)), 
                    _m('LUpperlip', (-0.0039, -0.0059, 0.0004)), 
                    _m('RUpperlip', (0.0039, -0.0059, 0.0004)), 
                    _m('LMouthBottom', (-0.0042, -0.0032, 0.0005)), 
                    _m('RMouthBottom', (0.0042, -0.0032, 0.0005)), 
                    _m('MUpperLip', (0, -0.0048, 0.0005)), _m('LMouthCorner', (-0.0016, -0.0001, 0)), 
                    _m('RMouthCorner', (0.0016, -0.0001, 0)), _m('MBottomLip', (0, -0.0015, 0.0004)), 
                    _m('LCaninus', (-0.0012, 0, 0)), _m('RCaninus', (0.0012, 0, 0)), 
                    _m('MJaw', (0, -0.0007, 0)), _m('MTongue', (0, -0.0007, 0))],
    'jawForward': [_m('LMouthBottom', (0, -0.0082, 0.0001)), _m('MBottomLip', (0, -0.0082, 0.0001)), 
                    _m('MJaw', (0, -0.0082, 0.0001)), _m('MTongue', (0, -0.0082, 0.0001)), 
                    _m('RMouthBottom', (0, -0.0082, 0.0001)), _m('LMasseter', (0, -0.0069, 0)), 
                    _m('RMasseter', (0, -0.0069, 0)), _m('LMouthCorner', (0, -0.0023, 0)), 
                    _m('RMouthCorner', (0, -0.0023, 0))],
    'jawOpen': [_m('MBottomLip', (0, 0.0021, -0.0185)), _m('LMouthBottom', (0, 0.0023, -0.0173)), 
                    _m('RMouthBottom', (0, 0.0023, -0.0173)), _m('MJaw', (0, 0.0028, -0.0144)), 
                    _m('MTongue', (0, 0.0016, -0.0141)), _m('LMasseter', (0, -0.0005, 0.0014)), 
                    _m('RMasseter', (0, -0.0005, 0.0014)), _m('LMouthCorner', (0, -0.0003, -0.0005)), 
                    _m('RMouthCorner', (0, -0.0003, -0.0005))],
    'mouthClose': [_m('MBottomLip', (0, -0.001, 0.0223)), _m('LMouthBottom', (0, -0.001, 0.0192)), 
                    _m('RMouthBottom', (0, -0.001, 0.0192)), _m('LUpperlip', (0, 0, -0.004)), 
                    _m('MUpperLip', (0, 0, -0.004)), _m('RUpperlip', (0, 0, -0.004)), 
                    _m('LMouthCorner', (0, 0, 0.0009)), _m('RMouthCorner', (0, 0, 0.0009))],
    'mouthFunnel': [_m('LUpperlip', (-0.0073, -0.0097, 0.0006)), _m('RUpperlip', (0.0073, -0.0097, 0.0006)), 
                    _m('MUpperLip', (0, -0.0105, 0.0044)), 
                    _m('LMouthBottom', (-0.006, -0.008, 0.0008)), 
                    _m('RMouthBottom', (0.006, -0.008, 0.0008)), 
                    _m('MBottomLip', (0, -0.0097, -0.0002)), 
                    _m('LMouthCorner', (-0.0054, -0.0035, 0)), 
                    _m('RMouthCorner', (0.0054, -0.0035, 0)), 
                    _m('LCaninus', (-0.0032, -0.0037, -0.0001)), 
                    _m('RCaninus', (0.0032, -0.0037, -0.0001)), 
                    _m('LMasseter', (-0.0024, 0.0019, 0.0006)), 
                    _m('RMasseter', (0.0024, 0.0019, 0.0006)), _m('MNose', (0, 0.0004, 0.0001))],
    'mouthPucker': [_m('LMasseter', (0.0062, -0.004, 0)), _m('RMasseter', (-0.0062, -0.004, 0)), 
                    _m('LMouthCorner', (0, -0.0071, 0)), _m('RMouthCorner', (0, -0.0071, 0)), 
                    _m('LCheek', (0, -0.0068, 0)), _m('RCheek', (0, -0.0068, 0)), 
                    _m('LCaninus', (0, -0.0066, 0)), _m('RCaninus', (0, -0.0066, 0)), 
                    _m('LMouthBottom', (0, -0.0017, 0)), _m('LUpperlip', (0, -0.0017, 0)), 
                    _m('MBottomLip', (0, -0.0017, 0)), _m('MUpperLip', (0, -0.0017, 0)), 
                    _m('RMouthBottom', (0, -0.0017, 0)), _m('RUpperlip', (0, -0.0017, 0))],
    'mouthRollLower': [_m('LMouthBottom', (0, 0.0094, 0.0037)), _m('MBottomLip', (0, 0.0094, 0.0037)), 
                    _m('RMouthBottom', (0, 0.0094, 0.0037))],
    'mouthRollUpper': [_m('LUpperlip', (0, 0.0044, -0.0036)), _m('MUpperLip', (0, 0.0044, -0.0036)), 
                    _m('RUpperlip', (0, 0.0044, -0.0036))],
    'mouthShrugLower': [_m('MBottomLip', (0, 0.0001, 0.0151)), _m('LMouthBottom', (0, 0.0001, 0.0073)), 
                    _m('RMouthBottom', (0, 0.0001, 0.0073))],
    'mouthShrugUpper': [_m('MUpperLip', (0, 0, 0.0059)), _m('LUpperlip', (0, 0, 0.0027)), _m('RUpperlip', (0, 0, 0.0027))],
    'tongueOut': [_m('MTongue', (0, -0.0252, 0.0084))],
}


def _espejo(poses):
    def lado(nombre):
        return {'L': 'R', 'R': 'L'}.get(nombre[0], nombre[0]) + nombre[1:] if nombre else nombre
    salida = []
    for hueso, (x, y, z), girar, pivote in poses:
        g = None
        if girar:
            eje, grados = girar
            g = (eje, grados if eje == 'X' else -grados)
        salida.append((lado(hueso), (-x, y, z), g, lado(pivote) if pivote else None))
    return salida


def poses_arkit():
    poses = dict(POSES_CENTRO)
    for clave, lista in POSES_IZQ.items():
        poses[clave] = lista
        poses[clave[:-4] + 'Right'] = _espejo(lista)
    faltan = [k for k in ARKIT if k not in poses]
    assert not faltan, faltan
    return poses


# ---------------------------------------------------------------------------------------------
# Utilidades
# ---------------------------------------------------------------------------------------------
def argumentos():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    p = argparse.ArgumentParser(prog='generar_arkit_adam.py', description=__doc__.split('\n')[0])
    p.add_argument('--maestro', help='.glb maestro de Adam (por defecto, el del proyecto)')
    p.add_argument('--salida', help='dónde escribir el resultado (por defecto, sobre el maestro)')
    p.add_argument('--modo', choices=['auto', 'huesos'], default='auto',
                   help='auto: ARKit esculpido del Rocketbox original; huesos: Pose-to-ShapeKey')
    p.add_argument('--fuente', help='Rocketbox original con los 28 huesos faciales (Business_Male_03_facial.fbx)')
    p.add_argument('--referencia', help='malla externa (.glb/.fbx) con ARKit esculpido; Surface Deform si la '
                                        'topología no coincide')
    p.add_argument('--surface-deform', action='store_true',
                   help='usar Surface Deform con la referencia aunque la topología coincida (prueba)')
    p.add_argument('--solo-revisar', action='store_true', help='solo mostrar mallas y huesos, sin escribir nada')
    return p.parse_args(argv)


def buscar(explicito, candidatos, que):
    if explicito:
        ruta = os.path.abspath(os.path.expanduser(explicito))
        if not os.path.isfile(ruta):
            sys.exit(f'[ERROR] No existe {que}: {ruta}')
        return ruta
    for c in candidatos:
        ruta = os.path.normpath(os.path.join(AQUI, c))
        if os.path.isfile(ruta):
            return ruta
    return None


def escena_limpia():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def importar(ruta):
    """Importa un .glb/.gltf/.fbx y devuelve los objetos nuevos."""
    antes = set(bpy.data.objects)
    ext = os.path.splitext(ruta)[1].lower()
    if ext in ('.glb', '.gltf'):
        bpy.ops.import_scene.gltf(filepath=ruta, disable_bone_shape=True)   # sin la Icosphere de los huesos
    elif ext == '.fbx':
        bpy.ops.import_scene.fbx(filepath=ruta)
    else:
        sys.exit(f'[ERROR] Formato no soportado: {ruta}')
    bpy.context.view_layer.update()
    return [o for o in bpy.data.objects if o not in antes]


def leer_gltf(ruta):
    """JSON y binario de un .glb, para comparar el esqueleto sin pasar por Blender."""
    datos = open(ruta, 'rb').read()
    if datos[:4] != b'glTF':
        sys.exit(f'[ERROR] {ruta} no es un .glb')
    largo = struct.unpack('<I', datos[12:16])[0]
    js = json.loads(datos[20:20 + largo])
    resto = datos[20 + largo:]
    binario = resto[8:8 + struct.unpack('<I', resto[:4])[0]] if len(resto) >= 8 else b''
    return js, binario


def matrices_enlace(js, binario):
    skin = js['skins'][0]
    acc = js['accessors'][skin['inverseBindMatrices']]
    vista = js['bufferViews'][acc['bufferView']]
    ini = vista.get('byteOffset', 0) + acc.get('byteOffset', 0)
    return np.frombuffer(binario, dtype='<f4', count=16 * acc['count'], offset=ini).reshape(-1, 16)


def norma_clave(nombre):
    """'AK_25_JawOpen' -> 'jawopen'; 'jawOpen' -> 'jawopen'."""
    base = nombre.split('_')[-1] if nombre.upper().startswith('AK_') else nombre
    return base.replace('_', '').replace('.', '').lower()


def es_hueso_facial(nombre):
    n = nombre[len(PREFIJO_RB):] if nombre.startswith(PREFIJO_RB) else nombre
    return n in HUESOS_FACIALES


def malla_de_la_cabeza(mallas):
    """La malla con la cabeza: la que llega más alto; si empatan, la de más vértices."""
    def alto(o):
        return max((o.matrix_world @ v.co).z for v in o.data.vertices)
    return max(mallas, key=lambda o: (round(alto(o), 3), len(o.data.vertices)))


def coordenadas_mundo(obj):
    mw = np.array(obj.matrix_world)
    co = np.empty(len(obj.data.vertices) * 3)
    obj.data.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    return co @ mw[:3, :3].T + mw[:3, 3]


def coordenadas_evaluadas(obj):
    """Vértices de la malla deformada (armadura y shape keys), en el espacio del mundo."""
    dg = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(dg)
    me = ev.to_mesh()
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get('co', co)
    ev.to_mesh_clear()
    mw = np.array(obj.matrix_world)
    return co.reshape(-1, 3) @ mw[:3, :3].T + mw[:3, 3]


def informe(objs, titulo):
    arm = [o for o in objs if o.type == 'ARMATURE']
    mallas = [o for o in objs if o.type == 'MESH']
    print(f'\n== {titulo} ==')
    for o in mallas:
        claves = o.data.shape_keys.key_blocks if o.data.shape_keys else []
        mods = ', '.join(f'{m.type}({m.object.name if getattr(m, "object", None) else "-"})' for m in o.modifiers)
        print(f'  MALLA "{o.name}": {len(o.data.vertices)} vértices, {len(o.data.polygons)} caras, '
              f'{len(o.data.materials)} materiales, {len(claves)} shape keys; modificadores: {mods or "ninguno"}')
    for a in arm:
        faciales = [b.name for b in a.data.bones if es_hueso_facial(b.name)]
        print(f'  ARMATURE "{a.name}": {len(a.data.bones)} huesos; faciales de Rocketbox: {len(faciales)}')
        for b in faciales:
            p = a.matrix_world @ a.data.bones[b].head_local
            print(f'     {b:<24} ({p.x:+.3f}, {p.y:+.3f}, {p.z:+.3f})')
    return arm, mallas


# ---------------------------------------------------------------------------------------------
# Fuentes de las 52 claves: cada una devuelve {clave_arkit: desplazamientos (N, 3) en el mundo}
# sobre los vértices de la malla de origen, junto con sus posiciones de reposo en el mundo.
# ---------------------------------------------------------------------------------------------
def claves_esculpidas(malla):
    """Desplazamientos (mundo) de las shape keys ARKit que ya trae una malla."""
    if not malla.data.shape_keys:
        return {}
    bloques = malla.data.shape_keys.key_blocks
    base = np.empty(len(malla.data.vertices) * 3)
    bloques[0].data.foreach_get('co', base)
    base = base.reshape(-1, 3)
    r3 = np.array(malla.matrix_world)[:3, :3]
    por_norma = {norma_clave(k): k for k in ARKIT}
    salida = {}
    for kb in bloques[1:]:
        clave = por_norma.get(norma_clave(kb.name))
        if clave and clave not in salida:
            co = np.empty(len(kb.data) * 3)
            kb.data.foreach_get('co', co)
            salida[clave] = (co.reshape(-1, 3) - base) @ r3.T
    return salida


def hornear_desde_huesos(arm, malla, claves):
    """Pose-to-ShapeKey: posa los huesos faciales, evalúa la malla y guarda el desplazamiento."""
    poses = poses_arkit()
    if malla.data.shape_keys:
        for kb in malla.data.shape_keys.key_blocks:
            kb.value = 0.0
    pbs = arm.pose.bones
    for pb in pbs:
        pb.matrix_basis = Matrix.Identity(4)
    bpy.context.view_layer.update()
    reposo = coordenadas_evaluadas(malla)
    aw = arm.matrix_world.copy()
    aw_inv = aw.inverted()
    salida = {}
    for clave in claves:
        movimientos = []
        for hueso, mover, girar, pivote in poses[clave]:
            nombre = PREFIJO_RB + hueso if PREFIJO_RB + hueso in pbs else hueso
            if nombre not in pbs:
                print(f'   [aviso] {clave}: falta el hueso {nombre}')
                continue
            pb = pbs[nombre]
            p = aw @ (arm.data.bones[PREFIJO_RB + pivote if PREFIJO_RB + pivote in arm.data.bones else pivote].head_local
                      if pivote else pb.bone.head_local)
            w = Matrix.Translation(Vector(mover))
            if girar:
                eje, grados = girar
                w = w @ Matrix.Translation(p) @ Matrix.Rotation(math.radians(grados), 4, eje) @ Matrix.Translation(-p)
            movimientos.append((0, pb, w))
        # Cada hueso de la lista queda en su reposo transformado por w (en el mundo), sin heredar el
        # movimiento del padre: así una traslación de MJaw no se suma otra vez a MBottomLip. Los hijos
        # que no están en la lista se quedan en su reposo. Se recorre de padres a hijos.
        listados = {pb.name: w for _, pb, w in movimientos}
        afectados = [pb for pb in pbs if pb.name in listados
                     or any(p.name in listados for p in pb.bone.parent_recursive)]
        for pb in sorted(afectados, key=lambda p: len(p.bone.parent_recursive)):
            w = listados.get(pb.name, Matrix.Identity(4))
            pb.matrix = aw_inv @ w @ aw @ pb.bone.matrix_local
            bpy.context.view_layer.update()
        salida[clave] = coordenadas_evaluadas(malla) - reposo
        for pb in pbs:                                   # restPose
            pb.matrix_basis = Matrix.Identity(4)
        bpy.context.view_layer.update()
    return salida


def correspondencia(origen_mundo, destino_mundo):
    """Para cada vértice del destino, el vértice del origen en el mismo sitio (o -1)."""
    kd = kdtree.KDTree(len(origen_mundo))
    for i, p in enumerate(origen_mundo):
        kd.insert(p, i)
    kd.balance()
    idx = np.full(len(destino_mundo), -1)
    dist = np.empty(len(destino_mundo))
    for j, p in enumerate(destino_mundo):
        _, i, d = kd.find(p)
        dist[j] = d
        if d <= TOLERANCIA_MISMA_MALLA:
            idx[j] = i
    return idx, dist


def transferir_por_vertices(deltas, origen_mundo, destino):
    """Copia los desplazamientos a la malla destino si es la misma malla (posiciones iguales).

    Devuelve None si la topología no coincide en la zona que se mueve."""
    destino_mundo = coordenadas_mundo(destino)
    idx, _ = correspondencia(origen_mundo, destino_mundo)
    mueve = np.zeros(len(origen_mundo), bool)
    for d in deltas.values():
        mueve |= np.linalg.norm(d, axis=1) > MINIMO_DESPLAZAMIENTO
    cubiertos = np.zeros(len(origen_mundo), bool)
    cubiertos[idx[idx >= 0]] = True
    faltan = int((mueve & ~cubiertos).sum())
    print(f'   correspondencia: {int((idx >= 0).sum())}/{len(destino_mundo)} vértices del maestro en el mismo '
          f'sitio que la fuente; vértices que se mueven sin pareja: {faltan}')
    if faltan:
        return None
    salida = {}
    for clave, d in deltas.items():
        t = np.zeros((len(destino_mundo), 3))
        t[idx >= 0] = d[idx[idx >= 0]]
        salida[clave] = t
    return salida


def transferir_surface_deform(fuente, destino, claves):
    """Surface Deform: el destino se ata a la superficie de la fuente; cada clave ARKit de la fuente se
    activa sola y se mide cuánto se mueve el destino. La fuente debe estar alineada en el mundo."""
    print(f'   Surface Deform: "{destino.name}" sobre "{fuente.name}"')
    estado = [(m, m.show_viewport) for m in destino.modifiers]
    for m, _ in estado:
        m.show_viewport = False                 # sin armadura: los desplazamientos quedan en reposo
    for kb in fuente.data.shape_keys.key_blocks:
        kb.value = 0.0
    mod = destino.modifiers.new('ARKit_SurfaceDeform', 'SURFACE_DEFORM')
    mod.target = fuente
    mod.falloff = 4.0
    bpy.context.view_layer.objects.active = destino
    while destino.modifiers[0] != mod:
        bpy.ops.object.modifier_move_up(modifier=mod.name)
    with bpy.context.temp_override(object=destino, active_object=destino):
        bpy.ops.object.surfacedeform_bind(modifier=mod.name)
    if not mod.is_bound:
        sys.exit('[ERROR] Surface Deform no pudo atar la malla (¿la referencia está alineada y es cerrada?)')
    bpy.context.view_layer.update()
    reposo = coordenadas_evaluadas(destino)
    por_norma = {norma_clave(kb.name): kb for kb in fuente.data.shape_keys.key_blocks[1:]}
    salida = {}
    for clave in claves:
        kb = por_norma.get(norma_clave(clave))
        if kb is None:
            continue
        kb.value = 1.0
        bpy.context.view_layer.update()
        salida[clave] = coordenadas_evaluadas(destino) - reposo
        kb.value = 0.0
    destino.modifiers.remove(mod)
    for m, visible in estado:
        m.show_viewport = visible
    bpy.context.view_layer.update()
    return salida


# ---------------------------------------------------------------------------------------------
# Escribir, exportar y verificar
# ---------------------------------------------------------------------------------------------
def escribir_claves(malla, deltas_mundo):
    if not malla.data.shape_keys:
        malla.shape_key_add(name='Basis', from_mix=False)
    bloques = malla.data.shape_keys.key_blocks
    basis = bloques[0]
    base = np.empty(len(malla.data.vertices) * 3)
    basis.data.foreach_get('co', base)
    base = base.reshape(-1, 3)
    inv = np.linalg.inv(np.array(malla.matrix_world)[:3, :3])
    for clave in ARKIT:
        d = deltas_mundo[clave] @ inv.T
        d[np.linalg.norm(d, axis=1) < 1e-6] = 0.0     # ruido: con ceros el exportador usa accesores dispersos
        kb = bloques.get(clave) or malla.shape_key_add(name=clave, from_mix=False)
        kb.relative_key = basis
        kb.value = 0.0
        kb.slider_min, kb.slider_max = 0.0, 1.0
        kb.data.foreach_set('co', (base + d).astype(np.float32).ravel())
    malla.data.update()


def exportar(ruta):
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=ruta,
        export_format='GLB',
        export_morph=True,
        export_morph_normal=False,      # el maestro original solo guarda POSITION en sus targets
        export_try_sparse_sk=True,      # las 52 solo mueven la cara: accesores dispersos, archivo pequeño
        export_apply=False,             # no aplicar modificadores: la malla sigue atada a la armadura
        export_def_bones=False,         # exportar todos los huesos, no solo los que deforman
        export_animations=True,         # conservar la animación Reposo del maestro
        export_yup=True,
    )


def verificar(original, exportado, mallas_originales):
    """Reimporta el exportado y lo compara con el original. Devuelve la lista de fallas."""
    fallas = []
    js_a, bin_a = leer_gltf(original)
    js_b, bin_b = leer_gltf(exportado)

    # (a) esqueleto: cantidad y nombres de huesos, reposo de cada nodo y matrices de enlace
    nombres = lambda js: [js['nodes'][j]['name'] for j in js['skins'][0]['joints']]
    ja, jb = nombres(js_a), nombres(js_b)
    if ja != jb:
        fallas.append(f'huesos distintos: {len(ja)} en el original, {len(jb)} exportados')
    nb = {n['name']: n for n in js_b['nodes']}
    peor = 0.0
    for n in js_a['nodes']:
        m = nb.get(n['name'])
        if m is None:
            fallas.append(f'falta el nodo {n["name"]}')
            continue
        for k, defecto in (('translation', [0, 0, 0]), ('rotation', [0, 0, 0, 1]), ('scale', [1, 1, 1])):
            x, y = np.array(n.get(k, defecto)), np.array(m.get(k, defecto))
            if k == 'rotation' and float(np.dot(x, y)) < 0:
                y = -y
            peor = max(peor, float(np.abs(x - y).max()))
    if peor > 1e-4:
        fallas.append(f'la pose de reposo de los nodos cambió (máx. {peor:.2e})')
    if ja == jb:
        dif_ibm = float(np.abs(matrices_enlace(js_a, bin_a) - matrices_enlace(js_b, bin_b)).max())
        if dif_ibm > 1e-4:
            fallas.append(f'las matrices de enlace cambiaron (máx. {dif_ibm:.2e})')
    else:
        dif_ibm = float('nan')
    anim_a = [a.get('name') for a in js_a.get('animations', [])]
    anim_b = [a.get('name') for a in js_b.get('animations', [])]
    if anim_a != anim_b:
        fallas.append(f'animaciones distintas: {anim_a} -> {anim_b}')

    # (b) reimportar en una escena limpia y medir las shape keys
    escena_limpia()
    objs = importar(exportado)
    arm = [o for o in objs if o.type == 'ARMATURE']
    mallas = [o for o in objs if o.type == 'MESH']
    huesos = len(arm[0].data.bones) if arm else 0
    if huesos != len(ja):
        fallas.append(f'Blender lee {huesos} huesos (se esperaban {len(ja)})')
    if sorted(o.name for o in mallas) != sorted(mallas_originales):
        fallas.append(f'mallas distintas: {mallas_originales} -> {[o.name for o in mallas]}')
    cara = malla_de_la_cabeza(mallas)
    bloques = cara.data.shape_keys.key_blocks if cara.data.shape_keys else {}
    base = np.empty(len(cara.data.vertices) * 3)
    bloques[0].data.foreach_get('co', base)
    base = base.reshape(-1, 3)
    vacias, faltan = [], []
    print('\n  Desplazamiento máximo de cada clave ARKit respecto a Basis (mm):')
    fila = []
    for clave in ARKIT:
        kb = bloques.get(clave)
        if kb is None:
            faltan.append(clave)
            continue
        co = np.empty(len(kb.data) * 3)
        kb.data.foreach_get('co', co)
        mm = float(np.linalg.norm(co.reshape(-1, 3) - base, axis=1).max()) * 1000
        if mm < MINIMO_DESPLAZAMIENTO * 1000:
            vacias.append(clave)
        fila.append(f'{clave} {mm:.1f}')
    for i in range(0, len(fila), 4):
        print('   ' + ' | '.join(fila[i:i + 4]))
    if faltan:
        fallas.append(f'faltan claves ARKit: {faltan}')
    if vacias:
        fallas.append(f'claves ARKit sin desplazamiento: {vacias}')
    perdidas = [k for k in PROYECTO if k not in bloques] if any(k in bloques for k in PROYECTO) else []
    if perdidas:
        fallas.append(f'se perdieron claves del proyecto: {perdidas}')

    print(f'\n  (a) huesos: {huesos} (original {len(ja)}), reposo máx. dif. {peor:.1e}, enlace máx. dif. {dif_ibm:.1e}')
    print(f'  (b) claves ARKit: {52 - len(faltan)}/52 presentes, {52 - len(faltan) - len(vacias)} con desplazamiento')
    print(f'  (c) claves del proyecto conservadas: {len([k for k in PROYECTO if k in bloques])}/{len(PROYECTO)}; '
          f'animaciones {anim_b}; total de shape keys en "{cara.name}": {len(bloques) - 1}')
    return fallas


# ---------------------------------------------------------------------------------------------
def main():
    args = argumentos()
    print(f'Blender {bpy.app.version_string} · generar_arkit_adam.py')
    maestro = buscar(args.maestro, CANDIDATOS_MAESTRO, 'el .glb maestro')
    if not maestro:
        sys.exit('[ERROR] No encontré el .glb maestro de Adam; pásalo con --maestro ruta/avatar.glb')
    salida = os.path.abspath(os.path.expanduser(args.salida)) if args.salida else maestro
    print(f'Maestro: {maestro}\nSalida:  {salida}')

    # 1. Respaldo e importación
    respaldo = maestro + '.bak-arkit'
    if not args.solo_revisar:
        if os.path.exists(respaldo):
            print(f'Respaldo ya existe (no se toca): {respaldo}')
        else:
            shutil.copy2(maestro, respaldo)
            print(f'Respaldo: {respaldo}')
    original = respaldo if os.path.exists(respaldo) else maestro   # se compara siempre con el original

    escena_limpia()
    objs = importar(maestro)
    arm_m, mallas_m = informe(objs, 'Maestro')
    if len(arm_m) != 1 or not mallas_m:
        sys.exit('[ERROR] Se esperaba un Armature y al menos una malla en el maestro')
    cara = malla_de_la_cabeza(mallas_m)
    print(f'  Malla de la cabeza: "{cara.name}"')
    faciales_maestro = [b for b in arm_m[0].data.bones if es_hueso_facial(b.name)]
    if not faciales_maestro:
        print('  El maestro no tiene huesos faciales: sus pesos se pasaron a Head al armar el esqueleto de 90 '
              'huesos. Las claves se generan en el Rocketbox original y se transfieren vértice a vértice.')

    # Fuente: Rocketbox original (huesos faciales + ARKit esculpido) y/o referencia externa
    fuente_ruta = buscar(args.fuente, CANDIDATOS_FUENTE, 'la fuente Rocketbox')
    ref_ruta = buscar(args.referencia, [], 'la referencia') if args.referencia else None
    fuente = None
    if fuente_ruta:
        f_objs = importar(fuente_ruta)
        f_arm, f_mallas = informe(f_objs, f'Fuente Rocketbox ({os.path.basename(fuente_ruta)})')
        fuente = {'arm': f_arm[0] if f_arm else None, 'malla': malla_de_la_cabeza(f_mallas)}
    referencia = None
    if ref_ruta:
        r_objs = importar(ref_ruta)
        _, r_mallas = informe(r_objs, f'Referencia ({os.path.basename(ref_ruta)})')
        con_arkit = [o for o in r_mallas if claves_esculpidas(o)]
        if not con_arkit:
            sys.exit('[ERROR] La referencia no tiene shape keys ARKit')
        referencia = max(con_arkit, key=lambda o: len(claves_esculpidas(o)))
    if args.solo_revisar:
        print('\nSolo revisión: no se escribió nada.')
        return

    # 2. Las 52 claves
    deltas = {}
    if referencia is not None:
        print(f'\n== Claves desde la referencia "{referencia.name}" ==')
        esculpidas = claves_esculpidas(referencia)
        r = None if args.surface_deform else transferir_por_vertices(esculpidas, coordenadas_mundo(referencia), cara)
        if r is None:
            r = transferir_surface_deform(referencia, cara, list(esculpidas))
        deltas.update(r)
    if fuente is not None and len(deltas) < 52:
        faltan = [k for k in ARKIT if k not in deltas]
        f_malla = fuente['malla']
        base_f = coordenadas_mundo(f_malla)
        if args.modo == 'auto':
            esculpidas = {k: v for k, v in claves_esculpidas(f_malla).items() if k in faltan}
            print(f'\n== {len(esculpidas)} claves esculpidas por Microsoft en el Rocketbox original ==')
            r = transferir_por_vertices(esculpidas, base_f, cara) if esculpidas else {}
            if r is None:
                sys.exit('[ERROR] La fuente no coincide con el maestro; usa --referencia (Surface Deform)')
            deltas.update(r)
            faltan = [k for k in ARKIT if k not in deltas]
        if faltan:
            if fuente['arm'] is None or not any(es_hueso_facial(b.name) for b in fuente['arm'].data.bones):
                sys.exit(f'[ERROR] Faltan {len(faltan)} claves y la fuente no tiene huesos faciales')
            print(f'\n== Pose-to-ShapeKey: {len(faltan)} claves desde los huesos faciales ==')
            horneadas = hornear_desde_huesos(fuente['arm'], f_malla, faltan)
            r = transferir_por_vertices(horneadas, base_f, cara)
            if r is None:
                sys.exit('[ERROR] La fuente no coincide con el maestro; usa --referencia (Surface Deform)')
            deltas.update(r)
            if args.modo == 'huesos':                 # cuánto se parecen a las esculpidas por Microsoft
                esculpidas = claves_esculpidas(f_malla)
                print('   Parecido con las esculpidas (coseno; 1 = misma dirección) y tamaño relativo:')
                fila = []
                for k in faltan:
                    if k in esculpidas:
                        a, b = horneadas[k].ravel(), esculpidas[k].ravel()
                        cos = float(a @ b / (np.linalg.norm(a) * np.linalg.norm(b) + 1e-12))
                        fila.append(f'{k} {cos:+.2f} x{np.linalg.norm(a) / (np.linalg.norm(b) + 1e-12):.2f}')
                for i in range(0, len(fila), 4):
                    print('     ' + ' | '.join(fila[i:i + 4]))
    faltan = [k for k in ARKIT if k not in deltas]
    if faltan:
        sys.exit(f'[ERROR] No se pudieron generar {len(faltan)} claves: {faltan}. Pasa --fuente '
                 'ruta/Business_Male_03_facial.fbx o --referencia.')

    # Quitar de la escena todo lo que no es del maestro antes de exportar
    for o in list(bpy.data.objects):
        if o not in objs:
            bpy.data.objects.remove(o, do_unlink=True)
    for a in list(bpy.data.armatures):
        if a.users == 0:
            bpy.data.armatures.remove(a)
    escribir_claves(cara, deltas)
    print(f'\n52 claves ARKit escritas en "{cara.name}" (después de las {len(cara.data.shape_keys.key_blocks) - 53} '
          'que ya tenía).')

    # 3. Exportar a un temporal, verificar y solo entonces reemplazar
    temporal = salida + '.arkit-tmp.glb'
    nombres_mallas = [o.name for o in mallas_m]
    exportar(temporal)
    print(f'\n== Verificación de {os.path.basename(temporal)} ({os.path.getsize(temporal) / 1e6:.2f} MB) ==')
    fallas = verificar(original, temporal, nombres_mallas)
    if fallas:
        print('\n[FALLÓ] No se reemplazó el maestro. Problemas:')
        for f in fallas:
            print('   - ' + f)
        print(f'El archivo de prueba quedó en {temporal}')
        sys.exit(1)
    os.replace(temporal, salida)
    print(f'\n[OK] {salida} ({os.path.getsize(salida) / 1e6:.2f} MB). Original en {respaldo}')


if __name__ == '__main__':
    main()
