import { z } from 'zod';
import type { Request, Response } from 'express';
import { CatalogosRepository, type TablaCatalogo } from '../repositories/catalogos.repository.js';
import { actorId } from '../middlewares/auth.middleware.js';
import { pool } from '../config/db.js';
import { responderError } from '../utils/errores.js';
import { registrarAuditoria } from '../utils/auditoria.js';

const repo = new CatalogosRepository();

// RF-32: campos editables de cada catálogo
const texto = (msg: string) => z.string().trim().min(1, msg);
const ESQUEMAS_CATALOGO = {
  modelos: z.object({
    nombre_modelo: texto('El nombre del modelo no puede quedar vacío').optional(),
    capacidad_caja: z.number({ error: 'La capacidad por caja debe ser un número' }).int().positive('La capacidad por caja debe ser mayor a 0').optional(),
    descripcion: z.string().optional(),
    activo: z.boolean().optional(),
  }),
  colores: z.object({
    nombre_color: texto('El nombre del color no puede quedar vacío').optional(),
    activo: z.boolean().optional(),
  }),
  clientes: z.object({
    nombre_cliente: texto('El nombre del cliente no puede quedar vacío').optional(),
    tipo_cliente: z.string().optional(),
    permite_mezcla_colores: z.boolean().optional(),
    requiere_etiqueta: z.boolean().optional(),
    requisitos_empaque: z.string().optional(),
    activo: z.boolean().optional(),
  }),
  catalogo_defectos: z.object({
    categoria: z.enum(['Apariencia', 'Funcional', 'Identificación', 'Empaque'], { error: 'Categoría de defecto no válida' }).optional(),
    descripcion: texto('La descripción del defecto no puede quedar vacía').optional(),
    severidad: z.enum(['Crítico', 'Mayor', 'Menor'], { error: 'Severidad no válida' }).optional(),
    activo: z.boolean().optional(),
  }),
} as const;

function actualizarCatalogo(tabla: TablaCatalogo, nombre: string) {
  return async (req: Request, res: Response) => {
    try {
      const parsed = ESQUEMAS_CATALOGO[tabla].strict().safeParse(req.body);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const msg = issue.code === 'unrecognized_keys' ? `Campo no editable en ${nombre}.` : issue.message;
        return res.status(400).json({ error: msg });
      }
      const r = await repo.actualizar(tabla, Number(req.params.id), parsed.data);
      if (!r) return res.status(404).json({ error: `El registro ${req.params.id} de ${nombre} no existe.` });
      await registrarAuditoria(pool, {
        id_usuario: actorId(req),
        modulo: 'Configuración',
        accion: `Edición de ${nombre}`,
        entidad: tabla,
        id_registro: r.despues.id,
        antes: JSON.stringify(r.antes),
        despues: JSON.stringify(r.despues),
        motivo: 'Gestión de catálogos (RF-32)',
      });
      res.json(r.despues);
    } catch (err: any) {
      responderError(res, err);
    }
  };
}

export class CatalogosController {
  static updateModelo = actualizarCatalogo('modelos', 'modelos');
  static updateColor = actualizarCatalogo('colores', 'colores');
  static updateCliente = actualizarCatalogo('clientes', 'clientes');
  static updateDefecto = actualizarCatalogo('catalogo_defectos', 'defectos');

  static async getLineas(_req: Request, res: Response) {
    try {
      const data = await repo.getLineas();
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async getTurnos(_req: Request, res: Response) {
    try {
      const data = await repo.getTurnos();
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async getModelos(_req: Request, res: Response) {
    try {
      const data = await repo.getModelos();
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  // RF-32 / P-38: Alta de modelos en catálogo con capacidad de caja oficial
  static async createModelo(req: Request, res: Response) {
    try {
      const { nombre_modelo, capacidad_caja, descripcion } = req.body;
      if (!nombre_modelo || !capacidad_caja || Number(capacidad_caja) <= 0) {
        return res.status(400).json({ error: 'Nombre de modelo y capacidad de caja (> 0) son obligatorios.' });
      }
      const nuevo = await repo.createModelo({
        nombre_modelo,
        capacidad_caja: Number(capacidad_caja),
        descripcion,
      });
      const idUsuario = actorId(req);
      await registrarAuditoria(pool, {
        id_usuario: idUsuario,
        modulo: 'Configuración',
        accion: `Alta de modelo ${nuevo.nombre_modelo}`,
        entidad: 'modelos',
        id_registro: nuevo.id,
        despues: JSON.stringify(nuevo),
        motivo: 'Gestión de catálogos (RF-32)',
      });
      res.status(201).json(nuevo);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async getColores(_req: Request, res: Response) {
    try {
      const data = await repo.getColores();
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async createColor(req: Request, res: Response) {
    try {
      const { nombre_color } = req.body;
      if (!nombre_color) {
        return res.status(400).json({ error: 'El nombre del color es obligatorio.' });
      }
      const nuevo = await repo.createColor({ nombre_color });
      const idUsuario = actorId(req);
      await registrarAuditoria(pool, {
        id_usuario: idUsuario,
        modulo: 'Configuración',
        accion: `Alta de color ${nuevo.nombre_color}`,
        entidad: 'colores',
        id_registro: nuevo.id,
        despues: JSON.stringify(nuevo),
        motivo: 'Gestión de catálogos (RF-32)',
      });
      res.status(201).json(nuevo);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async getDefectos(_req: Request, res: Response) {
    try {
      const data = await repo.getDefectos();
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async createDefecto(req: Request, res: Response) {
    try {
      const { categoria, descripcion, severidad } = req.body;
      const categoriasOficiales = ['Apariencia', 'Funcional', 'Identificación', 'Empaque'];
      if (!categoria || !categoriasOficiales.includes(categoria) || !descripcion) {
        return res.status(400).json({
          error: 'Categoría oficial (Apariencia, Funcional, Identificación, Empaque) y descripción son obligatorias (RF-14).',
        });
      }
      const nuevo = await repo.createDefecto({ categoria, descripcion, severidad });
      const idUsuario = actorId(req);
      await registrarAuditoria(pool, {
        id_usuario: idUsuario,
        modulo: 'Configuración',
        accion: `Alta de defecto: ${nuevo.descripcion}`,
        entidad: 'catalogo_defectos',
        id_registro: nuevo.id,
        despues: JSON.stringify(nuevo),
        motivo: 'Gestión de catálogos (RF-32)',
      });
      res.status(201).json(nuevo);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async getEstadosCalidad(_req: Request, res: Response) {
    try {
      const data = await repo.getEstadosCalidad();
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async getClientes(_req: Request, res: Response) {
    try {
      const data = await repo.getClientes();
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async createCliente(req: Request, res: Response) {
    try {
      const { nombre_cliente, tipo_cliente, permite_mezcla_colores, requiere_etiqueta, requisitos_empaque } = req.body;
      if (!nombre_cliente) {
        return res.status(400).json({ error: 'El nombre del cliente es obligatorio.' });
      }
      const nuevo = await repo.createCliente({
        nombre_cliente,
        tipo_cliente,
        permite_mezcla_colores,
        requiere_etiqueta,
        requisitos_empaque,
      });
      const idUsuario = actorId(req);
      await registrarAuditoria(pool, {
        id_usuario: idUsuario,
        modulo: 'Configuración',
        accion: `Alta de cliente ${nuevo.nombre_cliente}`,
        entidad: 'clientes',
        id_registro: nuevo.id,
        despues: JSON.stringify(nuevo),
        motivo: 'Gestión de catálogos (RF-32)',
      });
      res.status(201).json(nuevo);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async getTransportistas(_req: Request, res: Response) {
    try {
      const data = await repo.getTransportistas();
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async getRoles(_req: Request, res: Response) {
    try {
      const data = await repo.getRoles();
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }
}
