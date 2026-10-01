import { Request, Response } from "express";
import { buscarVendaDetalhe, listarVendas, sincronizarVendasML } from "../services/vendas.js";
import { FiltroVendas } from "../models/vendas.js";
import { ErroController } from "../models/utils.js";

const responderErro = (res: Response, error: unknown) => {
    const erro = error as ErroController;
    console.error(error);
    return res.status(erro.status || 500).json({ error: erro.message || "Erro interno", details: erro.details });
};

const filtrosDaQuery = (req: Request): FiltroVendas => ({
    data_de: typeof req.query.data_de === "string" ? req.query.data_de : undefined,
    data_ate: typeof req.query.data_ate === "string" ? req.query.data_ate : undefined,
    status: req.query.status === "pago" || req.query.status === "cancelado" ? req.query.status : undefined,
    id_anuncio: req.query.id_anuncio ? Number(req.query.id_anuncio) : undefined,
    id_produto: req.query.id_produto ? Number(req.query.id_produto) : undefined,
    busca: typeof req.query.busca === "string" ? req.query.busca : undefined,
});

export const listar = async (req: Request, res: Response) => {
    try {
        const vendas = await listarVendas(filtrosDaQuery(req));
        return res.json({ vendas });
    } catch (error) {
        return responderErro(res, error);
    }
};

export const buscar = async (req: Request, res: Response) => {
    try {
        const venda = await buscarVendaDetalhe(String(req.params.id));
        return res.json(venda);
    } catch (error) {
        return responderErro(res, error);
    }
};

export const sincronizar = async (_req: Request, res: Response) => {
    try {
        const resultado = await sincronizarVendasML();
        return res.json(resultado);
    } catch (error) {
        return responderErro(res, error);
    }
};
