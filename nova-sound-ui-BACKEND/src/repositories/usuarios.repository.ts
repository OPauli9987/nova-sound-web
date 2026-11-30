import { pool } from '../config/db.js';

export class UsuariosRepository {
  async getAll() {
    const res = await pool.query(`
      SELECT u.id, u.nomina, u.nombre_completo, u.usuario_login, u.id_rol, u.activo, r.nombre_rol
      FROM usuarios u
      LEFT JOIN roles r ON u.id_rol = r.id
      ORDER BY u.id ASC;
    `);
    return res.rows;
  }

  async create(data: {
    nomina: string;
    nombre_completo: string;
    usuario_login: string;
    id_rol: number;
    contrasena_hash: string;
  }) {
    const query = `
      INSERT INTO usuarios (nomina, nombre_completo, usuario_login, contrasena_hash, id_rol, activo)
      VALUES (UPPER($1), $2, LOWER($3), $4, $5, TRUE)
      RETURNING id, nomina, nombre_completo, usuario_login, id_rol, activo;
    `;
    const res = await pool.query(query, [
      data.nomina,
      data.nombre_completo,
      data.usuario_login,
      data.contrasena_hash,
      data.id_rol,
    ]);
    return res.rows[0];
  }

  // RF-32: edición de datos del usuario (la contraseña llega ya cifrada)
  async update(
    id: number,
    cambios: { nomina?: string; nombre_completo?: string; usuario_login?: string; id_rol?: number; contrasena_hash?: string }
  ) {
    const campos = Object.keys(cambios) as Array<keyof typeof cambios>;
    if (campos.length === 0) {
      const res = await pool.query('SELECT id, nomina, nombre_completo, usuario_login, id_rol, activo FROM usuarios WHERE id = $1', [id]);
      return res.rows[0] || null;
    }
    const expr = (c: string, i: number) =>
      c === 'nomina' ? `nomina = UPPER($${i})` : c === 'usuario_login' ? `usuario_login = LOWER($${i})` : `${c} = $${i}`;
    const res = await pool.query(
      `UPDATE usuarios SET ${campos.map((c, i) => expr(c, i + 1)).join(', ')} WHERE id = $${campos.length + 1}
       RETURNING id, nomina, nombre_completo, usuario_login, id_rol, activo;`,
      [...campos.map((c) => cambios[c]), id]
    );
    return res.rows[0] || null;
  }

  async toggleActivo(id: number) {
    const res = await pool.query(
      'UPDATE usuarios SET activo = NOT activo WHERE id = $1 RETURNING id, nomina, nombre_completo, usuario_login, id_rol, activo;',
      [id]
    );
    return res.rows[0];
  }

  async findByLoginOrNomina(identifier: string) {
    const res = await pool.query(`
      SELECT u.id, u.nomina, u.nombre_completo, u.usuario_login, u.contrasena_hash, u.id_rol, u.activo, r.nombre_rol
      FROM usuarios u
      LEFT JOIN roles r ON u.id_rol = r.id
      WHERE LOWER(u.usuario_login) = LOWER($1) OR UPPER(u.nomina) = UPPER($1)
      LIMIT 1;
    `, [identifier.trim()]);
    return res.rows[0] || null;
  }

  // BD-14 / RNF-01b: Obtener permisos asignados al rol para control de accesos RBAC
  async getPermisosByRol(idRol: number): Promise<string[]> {
    const res = await pool.query(
      `SELECT p.codigo_permiso
       FROM permisos p
       JOIN rol_permisos rp ON p.id = rp.id_permiso
       WHERE rp.id_rol = $1;`,
      [idRol]
    );
    return res.rows.map((r) => r.codigo_permiso);
  }
}
