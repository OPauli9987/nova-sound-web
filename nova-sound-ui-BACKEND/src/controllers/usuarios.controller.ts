import { z } from 'zod';
import type { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { UsuariosRepository } from '../repositories/usuarios.repository.js';
import { pool } from '../config/db.js';
import { firmarSesion, VIGENCIA_SESION } from '../config/auth.js';
import { responderError } from '../utils/errores.js';
import { actorId } from '../middlewares/auth.middleware.js';
import { registrarAuditoria } from '../utils/auditoria.js';

const repo = new UsuariosRepository();

export class UsuariosController {
  // RNF-01b / RNF-01c / P-02: Login seguro exclusivamente con hash bcrypt y retorno de permisos RBAC desde la BD
  static async login(req: Request, res: Response) {
    try {
      const { login, contrasena } = req.body;
      if (!login || !contrasena) {
        return res.status(400).json({ error: 'Debe ingresar nómina/usuario y contraseña.' });
      }

      const user = await repo.findByLoginOrNomina(login);
      if (!user) {
        return res.status(404).json({ error: `El usuario o nómina "${login}" no está registrado en el sistema.` });
      }

      if (!user.activo) {
        return res.status(403).json({ error: 'La credencial del usuario se encuentra inactiva. Contacte al Administrador.' });
      }

      // RNF-01c / P-02: Validación estricta de contraseña con hash bcrypt (prohibido texto plano)
      const passwordTrim = String(contrasena).trim();
      if (!user.contrasena_hash || !user.contrasena_hash.startsWith('$2')) {
        return res.status(401).json({
          error: 'Violación de Seguridad (RNF-01c): La cuenta no cuenta con un hash criptográfico válido (bcrypt).',
        });
      }

      const passwordValida = await bcrypt.compare(passwordTrim, user.contrasena_hash);
      if (!passwordValida) {
        return res.status(401).json({ error: 'Credenciales inválidas. Contraseña incorrecta.' });
      }

      // D5: línea y turno elegidos al entrar; quedan en la sesión y no se cambian sin volver a entrar
      const idLinea = req.body.id_linea ? Number(req.body.id_linea) : null;
      const idTurno = req.body.id_turno ? Number(req.body.id_turno) : null;
      if (idLinea && !(await pool.query('SELECT 1 FROM lineas WHERE id = $1', [idLinea])).rows.length) {
        return res.status(400).json({ error: 'La línea seleccionada no existe.' });
      }
      if (idTurno && !(await pool.query('SELECT 1 FROM turnos WHERE id = $1', [idTurno])).rows.length) {
        return res.status(400).json({ error: 'El turno seleccionado no existe.' });
      }

      // Obtener matriz de permisos del rol desde la BD (RNF-01b, BD-14)
      const permisos = await repo.getPermisosByRol(user.id_rol);

      // Registrar inicio de sesión en bitácora unificada (RN-12 / BD-15)
      await registrarAuditoria(pool, {
        id_usuario: user.id,
        modulo: 'Seguridad',
        accion: `Inicio de sesión de ${user.nombre_completo} (${user.nomina})`,
        entidad: 'usuarios',
        id_registro: user.id,
        motivo: `Autenticación de turno con rol ${user.nombre_rol}`,
      });

      res.json({
        ok: true,
        token: firmarSesion({ id_usuario: Number(user.id), id_linea: idLinea, id_turno: idTurno }),
        expira_en: VIGENCIA_SESION,
        sesion: { id_linea: idLinea, id_turno: idTurno },
        usuario: {
          id: user.id,
          nomina: user.nomina,
          nombre_completo: user.nombre_completo,
          usuario_login: user.usuario_login,
          id_rol: user.id_rol,
          nombre_rol: user.nombre_rol,
          activo: user.activo,
          permisos,
        },
      });
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async getAll(_req: Request, res: Response) {
    try {
      const data = await repo.getAll();
      res.json(data);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async create(req: Request, res: Response) {
    try {
      const { nomina, nombre_completo, usuario_login, id_rol, contrasena } = req.body;
      if (!nomina || !nombre_completo || !usuario_login || !id_rol) {
        return res.status(400).json({ error: 'Todos los campos son obligatorios.' });
      }
      // RNF-01c: sin contraseña por defecto
      if (typeof contrasena !== 'string' || contrasena.trim().length < 8) {
        return res.status(400).json({ error: 'La contraseña es obligatoria y debe tener al menos 8 caracteres.' });
      }

      // Hashear contraseña con bcrypt (RNF-01c)
      const salt = await bcrypt.genSalt(10);
      const contrasena_hash = await bcrypt.hash(contrasena.trim(), salt);

      const nuevo = await repo.create({
        nomina,
        nombre_completo,
        usuario_login,
        id_rol: Number(id_rol),
        contrasena_hash,
      });
      res.status(201).json(nuevo);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  // RF-32: edición de usuario (nómina, nombre, login, rol y, si se indica, contraseña nueva)
  static async update(req: Request, res: Response) {
    try {
      const esquema = z
        .object({
          nomina: z.string().trim().min(3, 'La nómina debe tener al menos 3 caracteres').optional(),
          nombre_completo: z.string().trim().min(3, 'El nombre debe tener al menos 3 caracteres').optional(),
          usuario_login: z.string().trim().min(3, 'El usuario debe tener al menos 3 caracteres').optional(),
          id_rol: z.number({ error: 'El rol debe ser un número' }).int().min(1, 'Rol no válido').max(9, 'Rol no válido').optional(),
          contrasena: z.string().trim().min(8, 'La contraseña debe tener al menos 8 caracteres').optional(),
        })
        .strict();
      const parsed = esquema.safeParse(req.body);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return res.status(400).json({ error: issue.code === 'unrecognized_keys' ? 'Hay campos que no se pueden editar.' : issue.message });
      }
      const { contrasena, ...datos } = parsed.data;
      const cambios: Record<string, unknown> = { ...datos };
      if (contrasena) cambios.contrasena_hash = await bcrypt.hash(contrasena, await bcrypt.genSalt(10));

      const id = Number(req.params.id);
      const anterior = (await repo.getAll()).find((u: any) => Number(u.id) === id);
      if (!anterior) return res.status(404).json({ error: `El usuario ${id} no existe.` });
      const actualizado = await repo.update(id, cambios);
      await registrarAuditoria(pool, {
        id_usuario: actorId(req),
        modulo: 'Sistema',
        accion: `Edición de usuario ${actualizado.usuario_login}${contrasena ? ' (con cambio de contraseña)' : ''}`,
        entidad: 'usuarios',
        id_registro: id,
        antes: JSON.stringify(anterior),
        despues: JSON.stringify(actualizado),
        motivo: 'Gestión de usuarios (RF-32)',
      });
      res.json(actualizado);
    } catch (err: any) {
      responderError(res, err);
    }
  }

  static async toggleActivo(req: Request, res: Response) {
    try {
      const id = Number(req.params.id);
      const updated = await repo.toggleActivo(id);
      if (!updated) return res.status(404).json({ error: `El usuario ${id} no existe.` });
      // RNF-04: la baja o reactivación queda con antes y después
      await registrarAuditoria(pool, {
        id_usuario: actorId(req),
        modulo: 'Sistema',
        accion: `${updated.activo ? 'Reactivación' : 'Baja'} de usuario ${updated.usuario_login}`,
        entidad: 'usuarios',
        id_registro: id,
        antes: { activo: !updated.activo },
        despues: { activo: updated.activo },
        motivo: typeof req.body?.motivo === 'string' && req.body.motivo.trim() ? req.body.motivo.trim() : 'Gestión de usuarios (RF-32)',
      });
      res.json(updated);
    } catch (err: any) {
      responderError(res, err);
    }
  }
}
