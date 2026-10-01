import { db } from "../utils/banco.js";
import {
    buscarConfiguracaoMercadoLivre,
    buscarPagamentoMercadoPago,
    buscarPedidoMercadoLivrePorId,
    obterTokenAcessoMercadoLivre,
} from "../utils/mercadoLivre.js";
import { buscarIdAnuncioPorCodigoItemML, removerAnuncioExcluidoNoML, sincronizarAnuncioIndividual } from "./anuncios.js";
import {
    buscarVendaPorCodigo,
    marcarVendaCancelada,
    processarPedidoVenda,
    reverterBaixaEstoque,
} from "./vendas.js";
import { buscarConfiguracaoSistema } from "./configuracao.js";
import { NotificacaoMercadoLivre, NotificacaoMercadoLivreLog } from "../models/mercadoLivre.js";

// Tópicos aceitos hoje (#43, #44). "shipments" é recebido e auditado, mas ainda não processado: o
// sistema não tem nenhum campo de status de envio para atualizar — ver
// documentação/referencias-api-mercado-livre/regras-e-uso-da-api.md.
const TOPICOS_PROCESSADOS = new Set(["orders_v2", "items", "items_prices", "payments"]);

// Só o resultado final de uma disputa devolve mercadoria ao estoque. "in_mediation" é o meio do
// caminho — a mediação pode terminar sem estorno — e por isso é auditado sem reverter nada.
const STATUS_PAGAMENTO_ESTORNADO = new Set(["refunded", "charged_back"]);

// O recurso vem como um path ("/orders/123", "/items/MLB456"); só o último segmento importa.
const extrairIdDoRecurso = (resource: string): string => resource.split("/").filter(Boolean).pop() ?? "";

const validarNotificacaoDaContaConectada = async (
    notificacao: NotificacaoMercadoLivre,
): Promise<boolean> => {
    const [configuracaoSistema, configuracaoToken] = await Promise.all([
        buscarConfiguracaoSistema(),
        buscarConfiguracaoMercadoLivre(),
    ]);

    const clientIdEsperado = configuracaoSistema.client_id_ml_configuracao_sistema;
    const idUsuarioEsperado = configuracaoToken?.id_usuario_token_mercado_livre;

    if (!clientIdEsperado || !idUsuarioEsperado) return false;

    return (
        String(notificacao.application_id) === String(clientIdEsperado) &&
        String(notificacao.user_id) === String(idUsuarioEsperado)
    );
};

const processarPedido = async (notificacao: NotificacaoMercadoLivre): Promise<string> => {
    const accessToken = await obterTokenAcessoMercadoLivre();
    const idPedido = extrairIdDoRecurso(notificacao.resource);
    const pedido = await buscarPedidoMercadoLivrePorId(accessToken, idPedido);
    const { inserida, baixaEstoqueAplicada, avisos } = await processarPedidoVenda(pedido);

    const partes = [inserida ? "venda inserida" : "venda atualizada"];
    if (baixaEstoqueAplicada) partes.push("baixa de estoque aplicada");
    if (avisos.length > 0) partes.push(...avisos);
    return partes.join("; ");
};

const processarItem = async (notificacao: NotificacaoMercadoLivre): Promise<string> => {
    const codigoItemML = extrairIdDoRecurso(notificacao.resource);
    const idAnuncio = await buscarIdAnuncioPorCodigoItemML(codigoItemML);

    if (!idAnuncio) {
        throw { ignorada: true, motivo: `Item ${codigoItemML} ainda não foi sincronizado localmente.` };
    }

    // Exclusão vem antes da ressincronização: um item apagado no ML não tem estado para copiar, e
    // insistir em ressincronizá-lo deixaria o registro local encalhado como encerrado para sempre.
    if (await removerAnuncioExcluidoNoML(idAnuncio, codigoItemML)) {
        return `Item ${codigoItemML} foi excluído no Mercado Livre; registro local #${idAnuncio} removido.`;
    }

    await sincronizarAnuncioIndividual(idAnuncio);
    return `Anúncio local #${idAnuncio} ressincronizado a partir do item ${codigoItemML}.`;
};

// Estorno de um pagamento já processado como pago: devolve ao estoque o que a venda baixou (#44).
// O pedido do marketplace é alcançado pelo vínculo que o próprio pagamento carrega — `order.id`
// (formato atual) ou `order_id` (formato antigo); sem nenhum dos dois é cobrança avulsa do Mercado
// Pago, sem pedido do Mercado Livre, e não há o que estornar aqui.
const processarPagamento = async (notificacao: NotificacaoMercadoLivre): Promise<string> => {
    const accessToken = await obterTokenAcessoMercadoLivre();
    const idPagamento = extrairIdDoRecurso(notificacao.resource);
    const pagamento = await buscarPagamentoMercadoPago(accessToken, idPagamento);

    if (!STATUS_PAGAMENTO_ESTORNADO.has(pagamento.status)) {
        throw {
            ignorada: true,
            motivo:
                pagamento.status === "in_mediation"
                    ? `Pagamento ${idPagamento} em mediação — auditado, sem reversão até o desfecho.`
                    : `Pagamento ${idPagamento} com status '${pagamento.status}' não exige reversão de estoque.`,
        };
    }

    const codVenda = pagamento.order?.id ?? pagamento.order_id;
    if (!codVenda) {
        throw {
            ignorada: true,
            motivo: `Pagamento ${idPagamento} não tem pedido do Mercado Livre associado.`,
        };
    }

    const venda = await buscarVendaPorCodigo(String(codVenda));
    if (!venda) {
        throw {
            ignorada: true,
            motivo: `Pedido ${codVenda} do pagamento ${idPagamento} nunca foi sincronizado localmente.`,
        };
    }

    const estoqueRevertido = await reverterBaixaEstoque(venda.id_venda);
    await marcarVendaCancelada(venda.id_venda);

    const detalhe = `Pagamento ${idPagamento} (${pagamento.status}${
        pagamento.status_detail ? `/${pagamento.status_detail}` : ""
    }) do pedido ${codVenda}: venda #${venda.id_venda} cancelada`;

    // Sem reversão aqui não é erro: ou a baixa nunca chegou a ser aplicada (pedido que nunca ficou
    // pago), ou este mesmo estorno já foi processado numa entrega anterior da notificação.
    return estoqueRevertido
        ? `${detalhe}; estoque devolvido.`
        : `${detalhe}; estoque não estava baixado, nada a devolver.`;
};

// Processa uma notificação já validada quanto ao formato (ver controllers/integracoesMercadoLivre.ts)
// e grava o resultado em notificacao_mercado_livre para auditoria — o ML não garante entrega única
// nem ordem, então o mesmo "_id" pode chegar mais de uma vez; cada tentativa gera uma linha própria.
export const processarNotificacaoMercadoLivre = async (
    notificacao: NotificacaoMercadoLivre,
): Promise<void> => {
    let status: "processada" | "ignorada" | "erro" = "ignorada";
    let detalhe = "";

    try {
        const contaConfere = await validarNotificacaoDaContaConectada(notificacao);
        if (!contaConfere) {
            detalhe = "Notificação de conta/aplicação diferente da conectada — ignorada.";
        } else if (!TOPICOS_PROCESSADOS.has(notificacao.topic)) {
            detalhe =
                notificacao.topic === "shipments"
                    ? "Tópico 'shipments' recebido e auditado; processamento ainda não implementado."
                    : `Tópico '${notificacao.topic}' não é tratado por este sistema.`;
        } else if (notificacao.topic === "orders_v2") {
            detalhe = await processarPedido(notificacao);
            status = "processada";
        } else if (notificacao.topic === "payments") {
            detalhe = await processarPagamento(notificacao);
            status = "processada";
        } else {
            detalhe = await processarItem(notificacao);
            status = "processada";
        }
    } catch (error) {
        const erroIgnorado = error as { ignorada?: boolean; motivo?: string };
        if (erroIgnorado?.ignorada) {
            status = "ignorada";
            detalhe = erroIgnorado.motivo ?? "Ignorada.";
        } else {
            status = "erro";
            detalhe = error instanceof Error ? error.message : JSON.stringify(error);
            console.error("Erro ao processar notificação do Mercado Livre:", notificacao, error);
        }
    }

    await db.query(
        `insert into notificacao_mercado_livre (
            codigo_notificacao_mercado_livre, topico_notificacao_mercado_livre,
            recurso_notificacao_mercado_livre, payload_notificacao_mercado_livre,
            status_notificacao_mercado_livre, detalhe_notificacao_mercado_livre
        ) values (?, ?, ?, ?, ?, ?)`,
        [notificacao._id, notificacao.topic, notificacao.resource, JSON.stringify(notificacao), status, detalhe],
    );
};

export const listarNotificacoesMercadoLivre = async (limite = 50): Promise<NotificacaoMercadoLivreLog[]> => {
    const linhas = (await db.query(
        `select
            id_notificacao_mercado_livre, codigo_notificacao_mercado_livre, topico_notificacao_mercado_livre,
            recurso_notificacao_mercado_livre, status_notificacao_mercado_livre,
            detalhe_notificacao_mercado_livre, recebida_em_notificacao_mercado_livre
        from notificacao_mercado_livre
        order by id_notificacao_mercado_livre desc
        limit ?`,
        [limite],
    )) as NotificacaoMercadoLivreLog[];

    return linhas;
};
