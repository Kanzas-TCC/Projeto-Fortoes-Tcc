import { db } from "../utils/banco.js";
import { AgrupamentoLucro, CompraDetalhe, FiltroCompras, FiltroFinanceiro, ItemCustoAusente, LinhaRankingLucro, RegraCustoEstimado, ResumoFinanceiro } from "../models/financeiro.js";
import { ErroController } from "../models/utils.js";
import { consultarTarifasEmLote } from "./anuncios.js";

type LinhaBase = {
    id_venda_item: number;
    id_venda: number;
    cod_venda: string;
    data_venda: Date | string;
    valor_venda_item: number;
    quantidade_venda_item: number;
    custo_venda_item: number | null;
    codigo_anuncio_item: string;
    id_anuncio_item: number;
    ignorar_custo_anuncio_item: number | boolean;
    id_anuncio: number;
    codigo_anuncio: string;
    titulo_anuncio: string;
    tipo_anuncio: "classico" | "premium";
    id_categoria: number | null;
    id_produto: number | null;
    nome_produto: string | null;
    sku_produto: string | null;
    id_familia: number | null;
    nome_familia: string | null;
};

// Base de todo o módulo financeiro: uma linha por item vendido, só de vendas "pago" (venda
// cancelada é ignorada no financeiro, conforme #25 — "Venda cancelada deve ser ignorada ou abatida
// conforme status salvo"; hoje o comportamento adotado é ignorar).
const buscarLinhasFinanceiro = async (filtros: FiltroFinanceiro): Promise<LinhaBase[]> => {
    const condicoes = ["v.status_venda = 'pago'"];
    const parametros: (string | number)[] = [];

    if (filtros.data_de) {
        condicoes.push("v.data_venda >= ?");
        parametros.push(filtros.data_de);
    }
    if (filtros.data_ate) {
        // `data_venda` é datetime: comparar `<= '2026-09-03'` viraria `<= 2026-09-03 00:00:00` e
        // deixaria de fora o dia inteiro escolhido como fim do período. O `< dia seguinte` inclui o
        // dia todo sem envolver a coluna numa função, que anularia o índice idx_venda_data.
        condicoes.push("v.data_venda < date_add(?, interval 1 day)");
        parametros.push(filtros.data_ate);
    }
    if (filtros.id_anuncio) {
        condicoes.push("a.id_anuncio = ?");
        parametros.push(filtros.id_anuncio);
    }
    if (filtros.id_produto) {
        condicoes.push("ai.id_produto = ?");
        parametros.push(filtros.id_produto);
    }
    if (filtros.id_familia) {
        condicoes.push("p.id_familia = ?");
        parametros.push(filtros.id_familia);
    }

    return (await db.query(
        `select
            v.id_venda, v.cod_venda, v.data_venda,
            vi.id_venda_item, vi.valor_venda_item, vi.quantidade_venda_item, vi.custo_venda_item,
            ai.codigo_anuncio_item, ai.id_produto, ai.id_anuncio_item, ai.ignorar_custo_anuncio_item,
            a.id_anuncio, a.codigo_anuncio, a.titulo_anuncio, a.tipo_anuncio,
            p.id_categoria,
            p.nome_produto, p.sku_produto, p.id_familia,
            f.nome_familia
         from venda v
         join venda_item vi on vi.id_venda = v.id_venda
         join anuncio_item ai on ai.id_anuncio_item = vi.id_anuncio_item
         join anuncio a on a.id_anuncio = ai.id_anuncio
         left join produto p on p.id_produto = ai.id_produto
         left join familia f on f.id_familia = p.id_familia
         where ${condicoes.join(" and ")}
         order by v.data_venda desc`,
        parametros,
    )) as LinhaBase[];
};

const faturamentoDaLinha = (linha: LinhaBase) => linha.valor_venda_item * linha.quantidade_venda_item;

// Um item só conta como "custo ausente" se o aviso dele não tiver sido dispensado no anúncio. O
// item continua entrando no faturamento e no lucro (com custo zero) — dispensar o aviso não muda
// número nenhum, só para de cobrar um vínculo que o usuário já decidiu que não vai existir.
const custoAusenteVisivel = (linha: LinhaBase) =>
    linha.custo_venda_item === null && !linha.ignorar_custo_anuncio_item;
const custoDaLinha = (linha: LinhaBase) => linha.custo_venda_item ?? 0;

// Gasto com reposição de estoque no período — todas as compras, tenham ou não sido vendidas. É o
// lado das saídas do fluxo de caixa, e não se confunde com o CMV calculado a partir das vendas.
const totalComprasNoPeriodo = async (filtros: FiltroFinanceiro): Promise<{ valor: number; total: number }> => {
    const condicoes: string[] = [];
    const parametros: (string | number)[] = [];

    if (filtros.data_de) {
        condicoes.push("e.data_entrada_estoque >= ?");
        parametros.push(filtros.data_de);
    }
    if (filtros.data_ate) {
        condicoes.push("e.data_entrada_estoque < date_add(?, interval 1 day)");
        parametros.push(filtros.data_ate);
    }
    if (filtros.id_produto) {
        condicoes.push("ei.id_produto = ?");
        parametros.push(filtros.id_produto);
    }

    const where = condicoes.length ? `where ${condicoes.join(" and ")}` : "";

    const [linha] = (await db.query(
        `select
            coalesce(sum(ei.quantidade_entrada_estoque_item * ei.custo_unitario_entrada_item), 0) as valor,
            count(distinct e.id_entrada_estoque) as total
         from entrada_estoque e
         join entrada_estoque_item ei on ei.id_entrada_estoque = e.id_entrada_estoque
         ${where}`,
        parametros,
    )) as { valor: number; total: number }[];

    return { valor: Number(linha?.valor ?? 0), total: Number(linha?.total ?? 0) };
};

export const resumoFinanceiro = async (filtros: FiltroFinanceiro): Promise<ResumoFinanceiro> => {
    const [linhas, compras] = await Promise.all([
        buscarLinhasFinanceiro(filtros),
        totalComprasNoPeriodo(filtros),
    ]);

    const faturamento = linhas.reduce((soma, linha) => soma + faturamentoDaLinha(linha), 0);
    const custo = linhas.reduce((soma, linha) => soma + custoDaLinha(linha), 0);
    const totalVendas = new Set(linhas.map((linha) => linha.id_venda)).size;
    const itensComCustoAusente = linhas.filter(custoAusenteVisivel).length;

    return {
        faturamento: Number(faturamento.toFixed(2)),
        custo: Number(custo.toFixed(2)),
        lucro: Number((faturamento - custo).toFixed(2)),
        custo_compras: Number(compras.valor.toFixed(2)),
        resultado_caixa: Number((faturamento - compras.valor).toFixed(2)),
        total_vendas: totalVendas,
        total_compras: compras.total,
        itens_com_custo_ausente: itensComCustoAusente,
    };
};

// Chave/rótulo de agrupamento por linha, conforme #25 ("por produto, família, anúncio e período").
type GrupoDaLinha = {
    chave: string;
    rotulo: string;
    // Preenchido quando o grupo corresponde a um anúncio só — sempre no agrupamento por anúncio, e
    // também nos buckets sem vínculo dos outros dois. É o que permite à tela oferecer o atalho de
    // vinculação direto na linha.
    idAnuncio: number | null;
    // Produto que existe no sistema mas não pertence a nenhuma família. Não é uma lacuna de
    // cadastro: é um produto individual, e precisa aparecer como tal em vez de somar a um balde
    // "Sem família" junto com todos os outros.
    individual: boolean;
};

const chaveRotulo = (linha: LinhaBase, agruparPor: AgrupamentoLucro): GrupoDaLinha => {
    const data = new Date(linha.data_venda);
    // Item vendido por um anúncio sem produto do sistema vinculado. Numa visão por produto ou por
    // família ele não tem nome próprio a mostrar — vira uma linha só, "Sem produto vinculado", que
    // diz quantos anúncios estão ali dentro. Quebrar por anúncio aqui seria repetir a visão por
    // anúncio dentro da visão por produto.
    const semVinculo = { chave: "sem-vinculo", rotulo: "Sem produto vinculado", idAnuncio: null, individual: false };

    switch (agruparPor) {
        case "produto":
            if (!linha.id_produto) return semVinculo;
            return {
                chave: `produto-${linha.id_produto}`,
                rotulo: linha.nome_produto ?? "Produto sem nome",
                idAnuncio: null,
                individual: false,
            };
        case "familia":
            if (linha.id_familia) {
                return {
                    chave: `familia-${linha.id_familia}`,
                    rotulo: linha.nome_familia ?? "Família sem nome",
                    idAnuncio: null,
                    individual: false,
                };
            }
            if (!linha.id_produto) return semVinculo;
            return {
                chave: `produto-${linha.id_produto}`,
                rotulo: linha.nome_produto ?? "Produto sem nome",
                idAnuncio: null,
                individual: true,
            };
        case "anuncio":
            return { chave: `anuncio-${linha.id_anuncio}`, rotulo: linha.titulo_anuncio, idAnuncio: linha.id_anuncio, individual: false };
        case "semana": {
            // Segunda-feira da semana da venda, como chave estável para agrupar.
            const inicioSemana = new Date(data);
            const diaSemana = (inicioSemana.getDay() + 6) % 7; // 0 = segunda
            inicioSemana.setDate(inicioSemana.getDate() - diaSemana);
            const chave = inicioSemana.toISOString().slice(0, 10);
            return { chave, rotulo: `Semana de ${chave}`, idAnuncio: null, individual: false };
        }
        case "mes": {
            const chave = `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, "0")}`;
            return { chave, rotulo: chave, idAnuncio: null, individual: false };
        }
        case "dia":
        default: {
            const chave = data.toISOString().slice(0, 10);
            return { chave, rotulo: chave, idAnuncio: null, individual: false };
        }
    }
};

export const lucroPorAgrupamento = async (
    filtros: FiltroFinanceiro,
    agruparPor: AgrupamentoLucro,
): Promise<LinhaRankingLucro[]> => {
    const linhas = await buscarLinhasFinanceiro(filtros);
    const grupos = new Map<string, LinhaRankingLucro>();
    // Fora da linha do grupo porque são conjuntos de deduplicação, não números somáveis: o mesmo
    // SKU e o mesmo anúncio se repetem a cada venda do grupo.
    const skusDoGrupo = new Map<string, Set<string>>();
    const anunciosDoGrupo = new Map<string, Set<number>>();

    for (const linha of linhas) {
        const { chave, rotulo, idAnuncio, individual } = chaveRotulo(linha, agruparPor);
        const grupo = grupos.get(chave) ?? {
            chave,
            rotulo,
            id_anuncio: idAnuncio,
            individual,
            faturamento: 0,
            custo: 0,
            lucro: 0,
            itens_com_custo_ausente: 0,
            quantidade_vendida: 0,
            preco_medio_unitario: 0,
            total_anuncios: 0,
            possui_custo: false,
            custo_estimado: false,
            skus: [],
        };

        grupo.faturamento += faturamentoDaLinha(linha);
        grupo.custo += custoDaLinha(linha);
        grupo.lucro = grupo.faturamento - grupo.custo;
        grupo.quantidade_vendida += linha.quantidade_venda_item;
        if (custoAusenteVisivel(linha)) grupo.itens_com_custo_ausente++;
        if (linha.custo_venda_item !== null) {
            grupo.possui_custo = true;
            if (!linha.id_produto) grupo.custo_estimado = true;
        }

        const anuncios = anunciosDoGrupo.get(chave) ?? new Set<number>();
        anuncios.add(linha.id_anuncio);
        anunciosDoGrupo.set(chave, anuncios);

        if (linha.sku_produto) {
            const skus = skusDoGrupo.get(chave) ?? new Set<string>();
            skus.add(linha.sku_produto);
            skusDoGrupo.set(chave, skus);
        }

        grupos.set(chave, grupo);
    }

    return [...grupos.values()]
        .map((grupo) => ({
            ...grupo,
            faturamento: Number(grupo.faturamento.toFixed(2)),
            custo: Number(grupo.custo.toFixed(2)),
            lucro: Number(grupo.lucro.toFixed(2)),
            preco_medio_unitario: grupo.quantidade_vendida
                ? Number((grupo.faturamento / grupo.quantidade_vendida).toFixed(2))
                : 0,
            total_anuncios: anunciosDoGrupo.get(grupo.chave)?.size ?? 0,
            skus: [...(skusDoGrupo.get(grupo.chave) ?? [])].sort(),
        }))
        // Ordena por faturamento, não por lucro: sem custo gravado, o lucro
        // desses grupos seria igual ao faturamento — o que os jogaria para o topo por falta de dado
        // em vez de por desempenho.
        .sort((a, b) => b.faturamento - a.faturamento);
};

type LinhaCompra = {
    id_entrada_estoque: number;
    origem_entrada_estoque: "NFE" | "MANUAL";
    chave_nfe_entrada_estoque: string | null;
    fornecedor_entrada_estoque: string;
    data_entrada_estoque: Date | string;
    observacao_entrada_estoque: string;
    id_entrada_estoque_item: number;
    id_produto: number;
    nome_produto: string | null;
    sku_produto: string | null;
    gtin_produto: string | null;
    ncm_produto: string | null;
    cest_produto: string | null;
    quantidade_entrada_estoque_item: number;
    custo_unitario_entrada_item: number;
};

const SELECT_COMPRA_ITENS = `
    select
        e.id_entrada_estoque, e.origem_entrada_estoque, e.chave_nfe_entrada_estoque,
        e.fornecedor_entrada_estoque, e.data_entrada_estoque, e.observacao_entrada_estoque,
        ei.id_entrada_estoque_item, ei.id_produto, ei.quantidade_entrada_estoque_item, ei.custo_unitario_entrada_item,
        p.nome_produto, p.sku_produto, p.gtin_produto, p.ncm_produto, p.cest_produto
    from entrada_estoque e
    join entrada_estoque_item ei on ei.id_entrada_estoque = e.id_entrada_estoque
    join produto p on p.id_produto = ei.id_produto
`;

const agruparLinhasEmCompras = (linhas: LinhaCompra[]): CompraDetalhe[] => {
    const compras = new Map<number, CompraDetalhe>();

    for (const linha of linhas) {
        if (!compras.has(linha.id_entrada_estoque)) {
            compras.set(linha.id_entrada_estoque, {
                id_entrada_estoque: linha.id_entrada_estoque,
                origem_entrada_estoque: linha.origem_entrada_estoque,
                chave_nfe_entrada_estoque: linha.chave_nfe_entrada_estoque,
                fornecedor_entrada_estoque: linha.fornecedor_entrada_estoque,
                data_entrada_estoque: linha.data_entrada_estoque,
                observacao_entrada_estoque: linha.observacao_entrada_estoque,
                valor_total_entrada: 0,
                itens: [],
            });
        }

        const compra = compras.get(linha.id_entrada_estoque)!;
        compra.itens.push({
            id_entrada_estoque_item: linha.id_entrada_estoque_item,
            id_produto: linha.id_produto,
            nome_produto: linha.nome_produto,
            sku_produto: linha.sku_produto,
            gtin_produto: linha.gtin_produto,
            ncm_produto: linha.ncm_produto,
            cest_produto: linha.cest_produto,
            quantidade_entrada_estoque_item: linha.quantidade_entrada_estoque_item,
            custo_unitario_entrada_item: linha.custo_unitario_entrada_item,
        });
        compra.valor_total_entrada = Number(
            (compra.valor_total_entrada + linha.quantidade_entrada_estoque_item * linha.custo_unitario_entrada_item).toFixed(2),
        );
    }

    return [...compras.values()];
};

// Aba "Compras" do financeiro: gastos da empresa vindos da entrada de estoque (NF-e ou cadastro
// manual em Produtos) — o outro lado do fluxo de caixa, ao lado das vendas.
export const listarCompras = async (filtros: FiltroCompras): Promise<CompraDetalhe[]> => {
    const condicoes: string[] = [];
    const parametros: (string | number)[] = [];

    if (filtros.data_de) {
        condicoes.push("e.data_entrada_estoque >= ?");
        parametros.push(filtros.data_de);
    }
    if (filtros.data_ate) {
        // Mesmo motivo do filtro de vendas: `data_entrada_estoque` é datetime.
        condicoes.push("e.data_entrada_estoque < date_add(?, interval 1 day)");
        parametros.push(filtros.data_ate);
    }
    if (filtros.id_produto) {
        condicoes.push("ei.id_produto = ?");
        parametros.push(filtros.id_produto);
    }
    if (filtros.busca?.trim()) {
        const termo = `%${filtros.busca.trim()}%`;
        condicoes.push(
            "(e.fornecedor_entrada_estoque like ? or e.chave_nfe_entrada_estoque like ? or p.nome_produto like ? or p.sku_produto like ?)",
        );
        parametros.push(termo, termo, termo, termo);
    }

    const where = condicoes.length ? `where ${condicoes.join(" and ")}` : "";

    const linhas = (await db.query(
        `${SELECT_COMPRA_ITENS} ${where} order by e.data_entrada_estoque desc, e.id_entrada_estoque desc`,
        parametros,
    )) as LinhaCompra[];

    return agruparLinhasEmCompras(linhas);
};

export const buscarCompraDetalhe = async (id: number | string): Promise<CompraDetalhe> => {
    const linhas = (await db.query(
        `${SELECT_COMPRA_ITENS} where e.id_entrada_estoque = ?`,
        [id],
    )) as LinhaCompra[];

    if (!linhas[0]) {
        throw { status: 404, message: "Compra não encontrada" } as ErroController;
    }

    return agruparLinhasEmCompras(linhas)[0];
};

// Itens com custo ausente, para a tela sinalizar (não ocultar) dados incompletos — #25/#26. São a
// matéria-prima do modal de custos: cada um vira uma linha selecionável que vai receber uma regra
// (custo zero ou lucro alvo) ou, melhor ainda, o vínculo do anúncio com um produto do sistema.
export const custosAusentesFinanceiro = async (filtros: FiltroFinanceiro): Promise<ItemCustoAusente[]> => {
    const linhas = await buscarLinhasFinanceiro(filtros);

    return linhas
        .filter((linha) => linha.custo_venda_item === null)
        .map((linha) => ({
            id_venda_item: linha.id_venda_item,
            id_venda: linha.id_venda,
            cod_venda: linha.cod_venda,
            data_venda: linha.data_venda,
            id_anuncio: linha.id_anuncio,
            id_anuncio_item: linha.id_anuncio_item,
            codigo_anuncio_item: linha.codigo_anuncio_item,
            tipo_anuncio: linha.tipo_anuncio,
            id_categoria: linha.id_categoria,
            titulo_anuncio: linha.titulo_anuncio,
            nome_produto: linha.nome_produto,
            quantidade_venda_item: linha.quantidade_venda_item,
            valor_venda_item: linha.valor_venda_item,
        }));
};

// Custo por unidade que a regra atribui a uma venda. A conta do lucro alvo é
//
//     custo = valor / (1 + percentual/100) - tarifa
//
// ou seja, do preço de venda tira-se o lucro desejado e a tarifa que o ML cobrou; o que sobra é o
// que a peça teria custado para aquele lucro se realizar. Quando a tarifa não pôde ser consultada,
// ou quando descontá-la levaria o custo abaixo de zero (item barato com tarifa alta), a tarifa sai
// da conta em vez de zerar o custo: um custo menor do que o real subestima o lucro, enquanto um
// custo zero o infla — e inflar é o erro que este modal existe para corrigir.
const custoUnitarioPelaRegra = (
    valorUnitario: number,
    regra: RegraCustoEstimado,
    tarifa: number | null,
): number => {
    if (regra.tipo === "zero") return 0;

    const semTarifa = valorUnitario / (1 + regra.percentual / 100);
    if (tarifa === null) return Number(semTarifa.toFixed(2));

    const comTarifa = semTarifa - tarifa;
    return Number((comTarifa > 0 ? comTarifa : semTarifa).toFixed(2));
};

// Preenche o custo das vendas escolhidas no modal de custos ausentes e para de cobrar o vínculo
// desses anúncios (ignorar_custo_anuncio_item), porque a decisão já foi tomada: o custo daquele
// anúncio é estimado. As vendas futuras dele nascem sem custo e não voltam a aparecer no aviso —
// a tela as identifica como estimadas por não terem produto vinculado, e o caminho definitivo
// continua sendo vincular o anúncio a um produto do sistema.
export const aplicarCustoEstimado = async (
    idsVendaItem: number[],
    regra: RegraCustoEstimado,
): Promise<{ aplicados: number; semTarifa: number }> => {
    if (!Array.isArray(idsVendaItem) || idsVendaItem.length === 0) {
        throw { status: 400, message: "Selecione ao menos uma venda" } as ErroController;
    }
    if (regra.tipo === "lucro" && !(regra.percentual > 0)) {
        throw { status: 400, message: "Informe um percentual de lucro maior que zero" } as ErroController;
    }

    const linhas = (await db.query(
        `select vi.id_venda_item, vi.valor_venda_item, vi.quantidade_venda_item,
                ai.id_anuncio_item, a.tipo_anuncio, p.id_categoria
         from venda_item vi
         join anuncio_item ai on ai.id_anuncio_item = vi.id_anuncio_item
         join anuncio a on a.id_anuncio = ai.id_anuncio
         left join produto p on p.id_produto = ai.id_produto
         where vi.id_venda_item in (?) and vi.custo_venda_item is null`,
        [idsVendaItem],
    )) as {
        id_venda_item: number;
        valor_venda_item: number;
        quantidade_venda_item: number;
        id_anuncio_item: number;
        tipo_anuncio: "classico" | "premium";
        id_categoria: number | null;
    }[];

    if (linhas.length === 0) {
        throw { status: 404, message: "Nenhuma das vendas selecionadas está sem custo" } as ErroController;
    }

    // Tarifas de uma vez só, e apenas quando a regra precisa delas. Falha aqui não derruba a
    // aplicação: cai no caminho sem tarifa, que é o combinado.
    let tarifas = new Map<string, number>();
    if (regra.tipo === "lucro") {
        try {
            const consultadas = await consultarTarifasEmLote(
                linhas.map((linha) => ({
                    preco: linha.valor_venda_item,
                    tipo_anuncio: linha.tipo_anuncio,
                    id_categoria: linha.id_categoria,
                })),
            );
            tarifas = new Map(consultadas.map((t) => [t.chave, t.tarifa]));
        } catch (erro) {
            console.error("Tarifa do ML indisponível ao estimar custo; seguindo sem descontá-la:", erro);
        }
    }

    let semTarifa = 0;

    for (const linha of linhas) {
        const chave = `${linha.valor_venda_item}|${linha.tipo_anuncio}|${linha.id_categoria ?? ""}`;
        const tarifa = regra.tipo === "lucro" ? tarifas.get(chave) ?? null : null;
        if (regra.tipo === "lucro" && tarifa === null) semTarifa++;

        const unitario = custoUnitarioPelaRegra(linha.valor_venda_item, regra, tarifa);

        // custo_venda_item é o custo da LINHA, não o unitário — mesma convenção de
        // aplicarBaixaEstoque em services/vendas.ts, que grava custo_produto * quantidade.
        await db.query("update venda_item set custo_venda_item = ? where id_venda_item = ?", [
            Number((unitario * linha.quantidade_venda_item).toFixed(2)),
            linha.id_venda_item,
        ]);
    }

    const idsAnuncioItem = [...new Set(linhas.map((linha) => linha.id_anuncio_item))];
    await db.query(
        "update anuncio_item set ignorar_custo_anuncio_item = true where id_anuncio_item in (?)",
        [idsAnuncioItem],
    );

    return { aplicados: linhas.length, semTarifa };
};
