import { Request, Response } from "express";
import {
    buscarCompraDetalhe,
    custosAusentesFinanceiro,
    aplicarCustoEstimado,
    listarCompras,
    lucroPorAgrupamento,
    resumoFinanceiro,
} from "../services/financeiro.js";
import { listarVendas } from "../services/vendas.js";
import { AgrupamentoLucro, FiltroCompras, FiltroFinanceiro, RegraCustoEstimado } from "../models/financeiro.js";
import { ErroController } from "../models/utils.js";

const responderErro = (res: Response, error: unknown) => {
    const erro = error as ErroController;
    console.error(error);
    return res.status(erro.status || 500).json({ error: erro.message || "Erro interno", details: erro.details });
};

const AGRUPAMENTOS_VALIDOS: AgrupamentoLucro[] = ["produto", "familia", "anuncio", "dia", "semana", "mes"];

const filtrosDaQuery = (req: Request): FiltroFinanceiro => ({
    data_de: typeof req.query.data_de === "string" ? req.query.data_de : undefined,
    data_ate: typeof req.query.data_ate === "string" ? req.query.data_ate : undefined,
    id_anuncio: req.query.id_anuncio ? Number(req.query.id_anuncio) : undefined,
    id_familia: req.query.id_familia ? Number(req.query.id_familia) : undefined,
    id_produto: req.query.id_produto ? Number(req.query.id_produto) : undefined,
});

const buscaDaQuery = (req: Request): string | undefined =>
    typeof req.query.busca === "string" ? req.query.busca : undefined;

export const resumo = async (req: Request, res: Response) => {
    try {
        const dados = await resumoFinanceiro(filtrosDaQuery(req));
        return res.json(dados);
    } catch (error) {
        return responderErro(res, error);
    }
};

export const vendas = async (req: Request, res: Response) => {
    try {
        const filtros = filtrosDaQuery(req);
        const dados = await listarVendas({
            ...filtros,
            status: "pago",
            busca: buscaDaQuery(req),
        });
        return res.json({ vendas: dados });
    } catch (error) {
        return responderErro(res, error);
    }
};

export const lucro = async (req: Request, res: Response) => {
    try {
        const agruparPorQuery = req.query.agrupar_por;
        const agruparPor: AgrupamentoLucro = AGRUPAMENTOS_VALIDOS.includes(agruparPorQuery as AgrupamentoLucro)
            ? (agruparPorQuery as AgrupamentoLucro)
            : "produto";

        const dados = await lucroPorAgrupamento(filtrosDaQuery(req), agruparPor);
        return res.json({ agrupado_por: agruparPor, linhas: dados });
    } catch (error) {
        return responderErro(res, error);
    }
};

export const custos = async (req: Request, res: Response) => {
    try {
        const dados = await custosAusentesFinanceiro(filtrosDaQuery(req));
        return res.json({ itens_com_custo_ausente: dados });
    } catch (error) {
        return responderErro(res, error);
    }
};

// Aplica a regra de custo escolhida no modal às vendas selecionadas. Substituiu o "ignorar": antes
// a única saída para uma venda sem custo era calar o aviso, e o lucro seguia calculado como se a
// peça fosse de graça. Agora a decisão vira número — zero assumido ou custo deduzido do lucro alvo.
export const aplicarCustos = async (req: Request, res: Response) => {
    try {
        const { itens, regra } = req.body as { itens?: unknown; regra?: RegraCustoEstimado };

        if (!Array.isArray(itens) || itens.some((id) => !Number.isInteger(id) || id <= 0)) {
            return res.status(400).json({ error: "Informe 'itens' como uma lista de ids de venda" });
        }
        if (regra?.tipo !== "zero" && regra?.tipo !== "lucro") {
            return res.status(400).json({ error: "Informe 'regra.tipo' como 'zero' ou 'lucro'" });
        }

        const resultado = await aplicarCustoEstimado(
            itens as number[],
            regra.tipo === "lucro" ? { tipo: "lucro", percentual: Number(regra.percentual) } : { tipo: "zero" },
        );

        return res.json(resultado);
    } catch (error) {
        return responderErro(res, error);
    }
};

export const compras = async (req: Request, res: Response) => {
    try {
        const filtros: FiltroCompras = {
            data_de: typeof req.query.data_de === "string" ? req.query.data_de : undefined,
            data_ate: typeof req.query.data_ate === "string" ? req.query.data_ate : undefined,
            id_produto: req.query.id_produto ? Number(req.query.id_produto) : undefined,
            busca: buscaDaQuery(req),
        };
        const dados = await listarCompras(filtros);
        return res.json({ compras: dados });
    } catch (error) {
        return responderErro(res, error);
    }
};

export const compraDetalhe = async (req: Request, res: Response) => {
    try {
        const dados = await buscarCompraDetalhe(String(req.params.id));
        return res.json(dados);
    } catch (error) {
        return responderErro(res, error);
    }
};
