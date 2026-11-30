import { EmbarquesRepository } from '../repositories/embarques.repository.js';
import { CajasRepository } from '../repositories/cajas.repository.js';

function errorConEstado(mensaje: string, statusCode: number) {
  const err = new Error(mensaje);
  (err as any).statusCode = statusCode;
  return err;
}

export class EmbarquesService {
  constructor(
    private repo = new EmbarquesRepository(),
    private cajasRepo = new CajasRepository()
  ) {}

  async getAll() {
    return this.repo.getAll();
  }

  async create(data: {
    referencia_embarque?: string;
    id_pedido?: number | string;
    id_cliente: number;
    id_transportista: number;
    fecha_programada: string;
    observaciones?: string;
    id_usuario_creo: number;
  }) {
    // RF-21: el embarque se liga a un pedido existente del mismo cliente; no se crean pedidos al vuelo
    if (data.id_pedido === undefined || data.id_pedido === null || String(data.id_pedido).trim() === '') {
      throw errorConEstado('Indique el pedido (número o folio) al que pertenece el embarque.', 400);
    }
    const pedido = await this.repo.findPedido(data.id_pedido);
    if (!pedido) {
      throw errorConEstado(`El pedido "${String(data.id_pedido).trim()}" no existe.`, 400);
    }
    if (Number(pedido.id_cliente) !== Number(data.id_cliente)) {
      throw errorConEstado(`El pedido ${pedido.folio} pertenece a otro cliente.`, 400);
    }
    if (data.referencia_embarque && (await this.repo.existeReferencia(String(data.referencia_embarque)))) {
      throw errorConEstado(`Ya existe un embarque con la referencia ${String(data.referencia_embarque).trim()}.`, 409);
    }
    return this.repo.create({ ...data, id_pedido: Number(pedido.id), folio_pedido: pedido.folio });
  }

  // RNF-03 / RF-23: un embarque despachado o cancelado ya no se modifica
  private async embarqueModificable(idEmbarque: number) {
    const embarque = await this.repo.getById(idEmbarque);
    if (!embarque) {
      throw errorConEstado(`El embarque con ID ${idEmbarque} no existe.`, 404);
    }
    if (embarque.estado === 'Despachado' || embarque.estado === 'Cancelado') {
      throw errorConEstado(`El embarque ${embarque.referencia_embarque} está ${embarque.estado}; ya no se puede modificar.`, 409);
    }
    return embarque;
  }

  // RF-22: edición persistente de transportista, fecha programada y observaciones
  async actualizar(
    idEmbarque: number,
    cambios: { id_transportista?: number; fecha_programada?: string; observaciones?: string },
    idUsuario: number
  ) {
    await this.embarqueModificable(idEmbarque);
    return this.repo.actualizar(idEmbarque, cambios, idUsuario);
  }

  // F-10 / RN-10: Asignar caja validando que esté CERRADA y que pertenezca al cliente
  async asignarCaja(idEmbarque: number, idCaja: number, idUsuario: number) {
    const embarque = await this.embarqueModificable(idEmbarque);

    const caja = await this.cajasRepo.getById(idCaja);
    if (!caja) {
      const err = new Error(`La caja con ID ${idCaja} no existe.`);
      (err as any).statusCode = 404;
      throw err;
    }

    // Regla 1: La caja debe estar cerrada
    if (caja.estado !== 'Cerrada') {
      const err = new Error(`Violación de Logística (RN-10): No se puede cargar la caja ${caja.codigo_caja} porque está ${caja.estado}. Solo se permiten cajas Cerradas.`);
      (err as any).statusCode = 400;
      throw err;
    }

    // Regla 2: El cliente de la caja debe coincidir con el cliente del embarque
    if (caja.id_cliente !== embarque.id_cliente) {
      const err = new Error(`Violación de Logística (RN-10): La caja ${caja.codigo_caja} pertenece al cliente ID ${caja.id_cliente}, pero el embarque es para el cliente ID ${embarque.id_cliente}.`);
      (err as any).statusCode = 400;
      throw err;
    }

    // F-10: una caja solo puede estar cargada en un embarque a la vez
    const otro = await this.repo.embarqueActivoDeCaja(idCaja);
    if (otro) {
      throw errorConEstado(`La caja ${caja.codigo_caja} ya está cargada en el embarque ${otro.referencia_embarque}.`, 409);
    }

    return this.repo.asignarCaja(idEmbarque, idCaja, idUsuario);
  }

  // F-11 / INC-C: Revalidación obligatoria de Calidad al Confirmar Salida
  // Resuelve el Incidente C (Evita la salida de unidades retenidas o no liberadas)
  async despachar(idEmbarque: number, idUsuarioConfirmo: number) {
    await this.embarqueModificable(idEmbarque);

    // 1. Validar que no haya cajas abiertas asignadas
    const cajasAbiertas = await this.repo.getCajasAbiertas(idEmbarque);
    if (cajasAbiertas.length > 0) {
      const codigos = cajasAbiertas.map((c) => c.codigo_caja).join(', ');
      const err = new Error(`Bloqueo de Embarque (RN-10): No se puede despachar porque existen cajas abiertas cargadas: [${codigos}].`);
      (err as any).statusCode = 400;
      throw err;
    }

    // 2. INC-C: Revalidar el estado de calidad de CADA unidad cargada en el embarque
    const retenidas = await this.repo.getUnidadesNoLiberadas(idEmbarque);
    if (retenidas.length > 0) {
      const detalleErrores = retenidas
        .map((u) => `Serie: ${u.numero_serie} en ${u.codigo_caja} (Estado: ${u.estado_calidad})`)
        .join('; ');

      const err = new Error(
        `BLOQUEO DE EMBARQUE (Incidente C / F-11): Se detectaron ${retenidas.length} unidad(es) NO liberadas en el andén. Disposiciones no aprobadas: ${detalleErrores}.`
      );
      (err as any).statusCode = 400;
      throw err;
    }

    return this.repo.despachar(idEmbarque, idUsuarioConfirmo);
  }

  // Cancelación real: solo embarques no despachados; libera sus cajas con el motivo
  async cancelar(idEmbarque: number, idUsuario: number, motivo: string) {
    if (!motivo || motivo.trim().length < 5) {
      throw errorConEstado('Indique el motivo de la cancelación (mínimo 5 caracteres).', 400);
    }
    await this.embarqueModificable(idEmbarque);
    return this.repo.cancelar(idEmbarque, idUsuario, motivo.trim());
  }

  async retirarCaja(idEmbarque: number, idCaja: number, idUsuario: number, motivo: string) {
    if (!motivo || motivo.trim().length < 5) {
      const err = new Error('Se requiere un motivo válido para retirar una caja del embarque.');
      (err as any).statusCode = 400;
      throw err;
    }
    await this.embarqueModificable(idEmbarque);
    const activo = await this.repo.embarqueActivoDeCaja(idCaja);
    if (!activo || Number(activo.id) !== Number(idEmbarque)) {
      throw errorConEstado(`La caja ID ${idCaja} no está cargada en este embarque.`, 404);
    }
    return this.repo.retirarCaja(idEmbarque, idCaja, idUsuario, motivo.trim());
  }

  async getHistorial(idEmbarque: number) {
    return this.repo.getHistorial(idEmbarque);
  }
}

