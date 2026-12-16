import { Request, Response, NextFunction } from 'express';
import type { TipoEnlaceAcceso } from '../generated/prisma';
import * as UsuarioService from '../services/usuario.service';
import { PutUsuarioRequest } from '../types/interfacesCCLF';
import { validatedParams } from '../middlewares/validation.middleware';
import { getUsuarioSchema } from '../validations/usuario.validation';

// Obtener todos los usuarios
export async function obtenerTodosUsuarios( req: Request, res: Response, next: NextFunction) {
    try {
        const result = await UsuarioService.getAllUsers();
        res.json({success: true, data:result});
    } catch (error) {
            next(error);
    }
}

// Obtener usuario por ID
export async function obtenerUsuarioPorId( req: Request<{ id: string }>, res: Response, next: NextFunction) {
    try {
        const { id } = validatedParams(req, getUsuarioSchema);
        const result = await UsuarioService.getUsuarioById(id);
        res.json({success: true, data:result});
    } catch (error) {
        next(error);
    }
}

// Crear usuario
export async function crearUsuario(req: Request, res: Response, next: NextFunction) {
    try {
        const usuario = await UsuarioService.createUser(req.body, req.user!);
        res.status(201).json({success: true,message: "Usuario creado exitosamente", data:usuario});
    } catch (error) {
        next(error);
    }   
}

// Actualizar usuario por ID
export async function actualizarUsuario(req: Request<{id: string}, {}, PutUsuarioRequest>, res: Response, next: NextFunction) {
    try {
        const { id } = validatedParams(req, getUsuarioSchema);
        const result = await UsuarioService.updateUser(id, req.body, req.user!);
        res.json({success: true, message: "Usuario actualizado exitosamente", data:result});
    } catch (error) {
        next(error);
    }
}

// Desactivar usuario por ID
export async function desactivarUsuario(req: Request<{ id: string }>, res: Response, next: NextFunction) {
    try {
        const { id } = validatedParams(req, getUsuarioSchema);
        const result = await UsuarioService.desactivarUsuario(id, req.user!);
        res.json({success: true, message: "Usuario desactivado exitosamente", data:result});
    } catch (error) {
        next(error);
    }
}

// Reactivar usuario por ID
export async function reactivarUsuario(req: Request<{ id: string }>, res: Response, next: NextFunction) {
    try {
        const { id } = validatedParams(req, getUsuarioSchema);
        const result = await UsuarioService.reactivarUsuario(id, req.user!);
        res.json({success: true, message: "Usuario reactivado exitosamente", data:result});
    } catch (error) {
        next(error);
    }
}

// Emitir un enlace de acceso. Es la única respuesta que lleva la credencial: no se puede volver a consultar.
// Devuelve el token y no una URL: la arma el frontend, que conoce su propia dirección.
const emitirEnlace = (tipo: TipoEnlaceAcceso) => async (req: Request<{ id: string }>, res: Response, next: NextFunction) => {
    try {
        const { id } = validatedParams(req, getUsuarioSchema);
        const enlace = await UsuarioService.emitirEnlace(id, tipo, req.user!);
        res.status(201).json({ success: true, message: 'Enlace generado exitosamente', data: enlace });
    } catch (error) {
        next(error);
    }
};
export const emitirEnlaceActivacion = emitirEnlace('ACTIVACION');
export const emitirEnlaceRecuperacion = emitirEnlace('RECUPERACION');

// Revocar los enlaces vigentes de un usuario
export async function revocarEnlaces(req: Request<{ id: string }>, res: Response, next: NextFunction) {
    try {
        const { id } = validatedParams(req, getUsuarioSchema);
        const revocados = await UsuarioService.revocarEnlaces(id, req.user!);
        res.json({ success: true, message: 'Enlaces revocados exitosamente', data: { revocados } });
    } catch (error) {
        next(error);
    }
}

