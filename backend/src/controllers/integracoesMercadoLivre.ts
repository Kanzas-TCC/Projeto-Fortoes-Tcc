import { Request, Response } from "express";
import { listarNotificacoesMercadoLivre, processarNotificacaoMercadoLivre } from "../services/integracoesMercadoLivre.js";
import { NotificacaoMercadoLivre } from "../models/mercadoLivre.js";

const corpoEValido = (corpo: unknown): corpo is NotificacaoMercadoLivre => {
    const c = corpo as Partial<NotificacaoMercadoLivre> | null;
    return (
        !!c &&
        typeof c._id === "string" &&
        typeof c.resource === "string" &&
        typeof c.topic === "string" &&
        (typeof c.user_id === "number" || typeof c.user_id === "string") &&
        (typeof c.application_id === "number" || typeof c.application_id === "string")
    );
};

// Callback pública (#43): o Mercado Livre não manda cookie de sessão, então esta rota fica de fora
// de exigirAutenticacao — a validação de que a notificação pertence à conta conectada acontece
// dentro de processarNotificacaoMercadoLivre, comparando user_id/application_id com o que está
// gravado em configuracao_sistema/token_mercado_livre.
//
// Responde 200 antes de processar — a doc do ML não é consistente quanto ao timeout aceito (varia
// entre ~500ms e 20s conforme a página), então o mais seguro é confirmar o recebimento primeiro e
// processar depois, sem bloquear a resposta na chamada à API do ML nem em nada mais. Isso também
// evita reenvio em loop: devolver erro faria o ML tentar de novo por um problema que reenviar não
// resolve; o resultado real (processada/ignorada/erro) fica em notificacao_mercado_livre para
// investigar depois. Processado inline (não enfileirado): o volume esperado é baixo — uma
// notificação por evento de pedido/anúncio — e o trabalho por notificação é pequeno (poucas
// queries + 1 chamada à API do ML), então enfileirar seria complexidade sem ganho real neste
// estágio.
export const receberEvento = async (req: Request, res: Response) => {
    if (!corpoEValido(req.body)) {
        return res.status(400).json({ error: "Corpo da notificação fora do formato esperado" });
    }

    res.sendStatus(200);

    try {
        await processarNotificacaoMercadoLivre(req.body as NotificacaoMercadoLivre);
    } catch (error) {
        // processarNotificacaoMercadoLivre já captura e loga qualquer erro de processamento na
        // própria tabela de auditoria; chegar aqui é falha ao gravar o log em si.
        console.error("Falha ao registrar notificação do Mercado Livre:", error);
    }
};

export const listarEventos = async (req: Request, res: Response) => {
    try {
        const limite = req.query.limite ? Number(req.query.limite) : undefined;
        const notificacoes = await listarNotificacoesMercadoLivre(limite);
        return res.json({ notificacoes });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ error: "Erro interno" });
    }
};
