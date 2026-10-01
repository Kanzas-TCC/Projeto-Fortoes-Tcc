import { db } from "../utils/banco.js";
import { GradeMercadoLivre, LinhaGradeMercadoLivre } from "../models/mercadoLivre.js";
import {
    atualizarAnuncioMercadoLivre,
    atualizarDescricaoMercadoLivre,
    buscarAnunciosEmLoteMercadoLivre,
    buscarAtributosCategoriaMercadoLivre,
    buscarDominioCategoriaMercadoLivre,
    buscarFichaGradeMercadoLivre,
    buscarGradeMercadoLivrePorId,
    buscarGradesMercadoLivre,
    criarGradeMercadoLivre,
    excluirGradeMercadoLivre,
    excluirAnuncioMercadoLivre,
    buscarDescricaoMercadoLivre,
    buscarTarifaMercadoLivre,
    criarAnuncioMercadoLivre,
    validarAnuncioMercadoLivre,
    listarAnunciosMercadoLivre,
    obterTokenAcessoMercadoLivre,
    buscarUsuarioMercadoLivre,
    extrairAvisosMercadoLivre,
    isAvisoDePrecoNaoAplicado,
    AnuncioML,
    AvisoMercadoLivre,
} from "../utils/mercadoLivre.js";
import { Anuncio, AnuncioComItens, AnuncioItem, AnuncioListagem, CriacaoAnuncioFamilia, CriacaoAnuncioProduto, EdicaoAnuncio, EdicaoAnuncioItem, EdicaoImagem, ImagemAnuncio, ResultadoEdicaoAnuncio, ResultadoSincronizacao } from "../models/anuncios.js";
import { ErroController } from "../models/utils.js";
import { buscarAtributosProdutoML, buscarProdutoParaAnuncio } from "./produtos.js";
import { obterModoHomologacaoML } from "./configuracao.js";

// Em modo homologação a criação não produz anúncio nenhum — nem no ML nem no banco —, então não
// há AnuncioComItens para devolver. A união obriga quem chama a decidir o que fazer nos dois casos,
// em vez de devolver um anúncio falso que o resto do sistema trataria como real.
// Fora da homologação a criação devolve o anúncio criado mais os avisos que o POST /items/validate
// levantou: causas de "type": "warning" não impedem a publicação, mas dizem o que o ML mudou por
// conta própria (frete grátis obrigatório, atributo ignorado) — coisas que o usuário precisa ver.
export type ResultadoCriacaoAnuncio =
    | (AnuncioComItens & { avisos?: string[] })
    | { homologacao: true; mensagem: string }
    | { validacao: true; avisos: string[] };

// Passada de validação sob demanda: a tela de configuração do anúncio pede a mesma checagem que a
// publicação faz (obrigatórios da categoria, SKU, estoque e o POST /items/validate do ML) antes de
// deixar avançar para a revisão. É a MESMA função da criação, com uma saída antecipada — duplicar o
// caminho faria a tela aprovar um payload que a publicação depois recusaria.
export type OpcoesCriacaoAnuncio = { somenteValidar?: boolean };

const LOTE_ML = 20;

// Prefixo do codigo_anuncio de um anúncio-pai que agrupa variações publicadas como MLBs separados,
// ligados pelo family_id do ML. Ex.: "FAM-524338486650312". Diferencia do anúncio único, cujo
// codigo_anuncio é o próprio MLB. Membros desse grupo têm codigo_anuncio_item = MLB real.
const PREFIXO_FAMILIA = "FAM-";

// Anúncio local que agrupa MLBs separados pelo family_id (variações de tamanho/cor publicadas como
// anúncios distintos no ML). Detectado pelo prefixo no codigo_anuncio.
const isAnuncioFamilia = (codigoAnuncio: string): boolean => codigoAnuncio.startsWith(PREFIXO_FAMILIA);

// O codigo_anuncio_item de um membro de família é o próprio MLB (ex.: "MLB4514374795").
const isCodigoMLB = (codigoItem: string): boolean => /^MLB\d+$/i.test(codigoItem);

// IDs de atributos do ML usados para nomear cada variação (tamanho/cor).
const obterValorAtributo = (anuncio: AnuncioML, id: string): string | null =>
    anuncio.attributes?.find((a) => a.id === id)?.value_name ?? null;

// Monta o nome da variação a partir de cor e tamanho. Ex.: "Cor: Azul / Tamanho: 38".
// Sem cor/tamanho, cai no título do anúncio para não ficar vazio.
const montarNomeVariacaoFamilia = (anuncio: AnuncioML): string => {
    const cor = obterValorAtributo(anuncio, "COLOR") ?? obterValorAtributo(anuncio, "MAIN_COLOR");
    const tamanho = obterValorAtributo(anuncio, "SIZE");
    const partes: string[] = [];
    if (cor) partes.push(`Cor: ${cor}`);
    if (tamanho) partes.push(`Tamanho: ${tamanho}`);
    return partes.length > 0 ? partes.join(" / ") : anuncio.title;
};

// Guia de tamanhos publicado, lido do próprio anúncio no ML (SIZE_GRID_ID no item e
// SIZE_GRID_ROW_ID na variação). É o único caminho para anúncio importado: ele não tem produto
// cadastrado, então não há categoria, gênero nem preferência local de onde deduzir a tabela.
const gradePublicadaML = (anuncio: AnuncioML) => ({
    codigo_grade_ml: obterValorAtributo(anuncio, "SIZE_GRID_ID"),
    codigo_linha_grade_ml: obterValorAtributo(anuncio, "SIZE_GRID_ROW_ID"),
});

// Subconjunto de atributos de variação guardado em anuncio_item.atributos_anuncio_item (JSON).
const montarAtributosVariacao = (anuncio: AnuncioML): Record<string, string> | null => {
    const atributos: Record<string, string> = {};
    for (const id of ["SIZE", "COLOR", "MAIN_COLOR", "GENDER"]) {
        const valor = obterValorAtributo(anuncio, id);
        if (valor) atributos[id] = valor;
    }
    return Object.keys(atributos).length > 0 ? atributos : null;
};

// Status do anúncio-pai derivado dos membros: ativo se algum ativo, senão pausado se algum pausado.
const statusAgregadoFamilia = (membros: AnuncioML[]): "ativo" | "pausado" | "encerrado" => {
    const statuses = membros.map((m) => normalizarStatusML(m.status));
    if (statuses.includes("ativo")) return "ativo";
    if (statuses.includes("pausado")) return "pausado";
    return "encerrado";
};

// Agrupa uma lista por uma chave derivada de cada item.
const agruparPor = (lista: AnuncioML[], chave: (a: AnuncioML) => string): Map<string, AnuncioML[]> => {
    const mapa = new Map<string, AnuncioML[]>();
    for (const item of lista) {
        const k = chave(item);
        const grupo = mapa.get(k);
        if (grupo) grupo.push(item);
        else mapa.set(k, [item]);
    }
    return mapa;
};

// Quantidade de valores distintos (não nulos) de um atributo entre os membros.
const distintos = (membros: AnuncioML[], id: string): number => {
    const valores = new Set<string>();
    for (const m of membros) {
        const v = obterValorAtributo(m, id);
        if (v) valores.add(v);
    }
    return valores.size;
};

// (A) Família é variação REAL só se os membros diferem em SIZE e/ou COLOR (2+ valores distintos).
// Caso contrário é duplicação/republicação do mesmo produto (mesmo SKU/catálogo), não variação.
const isFamiliaVariacao = (membros: AnuncioML[]): boolean =>
    distintos(membros, "SIZE") >= 2 ||
    distintos(membros, "COLOR") >= 2 ||
    distintos(membros, "MAIN_COLOR") >= 2;

// (B) Chave de deduplicação de anúncios repetidos: produto de catálogo, senão GTIN, senão o MLB.
const chaveDedup = (anuncio: AnuncioML): string =>
    anuncio.catalog_product_id || obterValorAtributo(anuncio, "GTIN") || anuncio.id;

// Combinação cor/tamanho — deduplica membros repetidos da MESMA variação dentro de uma família real.
const chaveVariacao = (anuncio: AnuncioML): string =>
    `${obterValorAtributo(anuncio, "COLOR") ?? obterValorAtributo(anuncio, "MAIN_COLOR") ?? ""}|${obterValorAtributo(anuncio, "SIZE") ?? ""}`;

// Escolhe o anúncio canônico entre duplicados: prioriza status ativo, depois o MLB mais novo (id maior).
const escolherCanonico = (membros: AnuncioML[]): AnuncioML => {
    const peso = (s: string) => (s === "active" ? 2 : s === "paused" ? 1 : 0);
    return [...membros].sort((a, b) => {
        const d = peso(b.status) - peso(a.status);
        if (d !== 0) return d;
        return Number(b.id.replace(/\D/g, "")) - Number(a.id.replace(/\D/g, ""));
    })[0];
};

const normalizarStatusML = (status: string): "ativo" | "pausado" | "encerrado" => {
    if (status === "active") return "ativo";
    if (status === "paused") return "pausado";
    return "encerrado";
};

// Mapeia status local para o valor aceito pela API do ML (lowercase, case sensitive).
const STATUS_LOCAL_PARA_ML: Record<"ativo" | "pausado" | "encerrado", "active" | "paused" | "closed"> = {
    ativo: "active",
    pausado: "paused",
    encerrado: "closed",
};

// O id de variação do ML fica embutido em codigo_anuncio_item como "{MLB}-VAR-{id}".
// Itens sem variação usam o sufixo "-UNICO" e não têm id de variação.
const extrairIdVariacaoML = (codigoItem: string): number | null => {
    const match = codigoItem.match(/-VAR-(\d+)$/);
    return match ? Number(match[1]) : null;
};

const normalizarTipoAnuncio = (listingType: string): "classico" | "premium" => {
    return listingType === "gold_special" || listingType === "gold_pro" ? "premium" : "classico";
};

// Converte thumbnail do ML para URL HTTPS em tamanho maior (substitui -I por -O).
const normalizarThumbnailML = (thumbnail: string): string => {
    return thumbnail.replace(/-I\.jpg$/, "-O.jpg").replace(/^http:/, "https:");
};

// Extrai a galeria completa de um anúncio do ML (não só a capa), em HTTPS e tamanho cheio (-O).
// Sem pictures, cai na thumbnail. Mantém a ordem do ML (índice 0 = capa).
const extrairFotosML = (anuncio: AnuncioML): string[] => {
    const urls = (anuncio.pictures ?? [])
        .map((p) => p.secure_url || p.url || "")
        .filter((u) => u.length > 0)
        .map((u) => u.replace(/^http:/, "https:"));
    if (urls.length > 0) return urls;
    return anuncio.thumbnail ? [normalizarThumbnailML(anuncio.thumbnail)] : [];
};

// Regrava a galeria do item com TODAS as fotos do ML, na ordem (0 = capa). Substitui o conteúdo
// anterior para refletir adições/remoções/reordenação feitas no ML.
const sincronizarImagensItem = async (idAnuncioItem: number, urls: string[]) => {
    if (urls.length === 0) return;
    await db.query(`delete from imagem where id_anuncio_item = ?`, [idAnuncioItem]);
    for (let i = 0; i < urls.length; i++) {
        await db.query(
            `insert into imagem (id_anuncio_item, url_imagem, ordem_exibicao_imagem) values (?, ?, ?)`,
            [idAnuncioItem, urls[i], i],
        );
    }
};

export const listarAnunciosLocais = async (): Promise<AnuncioListagem[]> => {
    const linhas = (await db.query(
        `select
            a.id_anuncio,
            a.codigo_anuncio,
            a.titulo_anuncio,
            a.tipo_anuncio,
            a.status_anuncio,
            a.permalink_anuncio,
            a.tipo_origem_anuncio,
            a.id_familia,
            f.nome_familia,
            a.id_produto,
            p.nome_produto,
            min(ai.valor_venda_anuncio_item) as preco_minimo,
            max(ai.valor_venda_anuncio_item) as preco_maximo,
            coalesce(sum(ai.quantidade_anuncio_item), 0) as quantidade_total,
            count(ai.id_anuncio_item) as total_itens,
            -- Conta variações: itens "-VAR-" (variação nativa do ML) e membros de família (MLBs
            -- separados, codigo = próprio MLB); exclui apenas o item "-UNICO" do anúncio simples.
            coalesce(sum(case when ai.codigo_anuncio_item like '%-UNICO' then 0 else 1 end), 0) as total_variacoes,
            -- Custo dos produtos vinculados ao anúncio. custo_produto é not null com default 0,
            -- e 0 aqui significa "nunca informado", não "de graça" — por isso o nullif: um custo
            -- zerado não pode virar lucro de 100% na listagem.
            min(nullif(pr.custo_produto, 0)) as custo_minimo,
            max(nullif(pr.custo_produto, 0)) as custo_maximo,
            count(nullif(pr.custo_produto, 0)) as itens_com_custo,
            -- Itens que apontam para um produto do sistema: separa "anúncio sem vínculo nenhum"
            -- (não há custo a cobrar) de "vinculado, mas com custo em branco" (a tela avisa).
            count(ai.id_produto) as itens_com_produto,
            -- Categoria de um dos produtos vinculados: a tarifa do ML varia por categoria, e sem
            -- ela a margem exibida seria a de uma categoria genérica.
            min(pr.id_categoria) as id_categoria,
            -- Custo estimado: média ponderada do custo que a tela do Financeiro atribuiu às vendas
            -- deste anúncio quando ele não tem produto vinculado (regra de custo zero ou de lucro
            -- alvo). Não é custo de cadastro — a listagem mostra marcado como estimativa, porque
            -- confundir os dois faria passar por medido um número que foi arbitrado.
            (
                select sum(vi.custo_venda_item) / nullif(sum(vi.quantidade_venda_item), 0)
                from venda_item vi
                join anuncio_item ai3 on ai3.id_anuncio_item = vi.id_anuncio_item
                where ai3.id_anuncio = a.id_anuncio
                  and ai3.id_produto is null
                  and vi.custo_venda_item is not null
            ) as custo_estimado,
            (
                select img.url_imagem
                from anuncio_item ai2
                join imagem img on img.id_anuncio_item = ai2.id_anuncio_item
                where ai2.id_anuncio = a.id_anuncio
                order by ai2.id_anuncio_item asc, img.ordem_exibicao_imagem asc
                limit 1
            ) as thumbnail
        from anuncio a
        left join familia f on f.id_familia = a.id_familia
        left join produto p on p.id_produto = a.id_produto
        left join anuncio_item ai on ai.id_anuncio = a.id_anuncio
        left join produto pr on pr.id_produto = ai.id_produto
        group by a.id_anuncio
        order by a.id_anuncio desc`,
    )) as AnuncioListagem[];

    return linhas;
};

export const buscarVinculosDisponiveis = async () => {
    const familias = (await db.query(
        `select id_familia, nome_familia from familia order by nome_familia`,
    )) as { id_familia: number; nome_familia: string }[];

    const produtos = (await db.query(
        `select id_produto, nome_produto, sku_produto from produto where id_familia is null order by nome_produto`,
    )) as { id_produto: number; nome_produto: string; sku_produto: string }[];

    return { familias, produtos };
};

export const vincularAnuncio = async (
    idAnuncio: number,
    tipo: "familia" | "produto" | "desvincular",
    idVinculo: number | null,
) => {
    let resultado: { affectedRows: number | bigint };
    if (tipo === "familia") {
        resultado = (await db.query(
            `update anuncio set id_familia = ?, id_produto = null where id_anuncio = ?`,
            [idVinculo, idAnuncio],
        )) as { affectedRows: number | bigint };
    } else if (tipo === "produto") {
        resultado = (await db.query(
            `update anuncio set id_produto = ?, id_familia = null where id_anuncio = ?`,
            [idVinculo, idAnuncio],
        )) as { affectedRows: number | bigint };
    } else {
        resultado = (await db.query(
            `update anuncio set id_familia = null, id_produto = null where id_anuncio = ?`,
            [idAnuncio],
        )) as { affectedRows: number | bigint };
    }
    if (Number(resultado.affectedRows) === 0) {
        throw { status: 404, message: "Anúncio não encontrado" };
    }
};

// Upsert de um anuncio_item; retorna o id (novo ou existente) para sincronizar a imagem.
const upsertAnuncioItem = async (
    idAnuncio: number,
    codigoItem: string,
    nomeItem: string | null,
    valor: number,
    quantidade: number,
    status: "ativo" | "pausado" | "encerrado",
    atributos: Record<string, string> | null,
    permalink: string | null,
    // Guia de tamanhos que o anúncio usa no ML. Anúncio importado não tem produto nem família aqui,
    // então não há preferência a consultar: o que vale é o que o próprio ML devolve. Sem isto a
    // tela mostraria "sem tabela" para uma calça que tem tabela no ML.
    grade: { codigo_grade_ml: string | null; codigo_linha_grade_ml: string | null } = {
        codigo_grade_ml: null,
        codigo_linha_grade_ml: null,
    },
): Promise<number | undefined> => {
    const resultadoItem = (await db.query(
        `insert into anuncio_item (
            id_anuncio, id_produto, codigo_anuncio_item, nome_anuncio_item,
            valor_venda_anuncio_item, quantidade_anuncio_item, status_anuncio_item, atributos_anuncio_item,
            permalink_anuncio_item, codigo_grade_ml, codigo_linha_grade_ml
        ) values (?, null, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        on duplicate key update
            nome_anuncio_item = values(nome_anuncio_item),
            valor_venda_anuncio_item = values(valor_venda_anuncio_item),
            quantidade_anuncio_item = values(quantidade_anuncio_item),
            status_anuncio_item = values(status_anuncio_item),
            atributos_anuncio_item = values(atributos_anuncio_item),
            permalink_anuncio_item = values(permalink_anuncio_item),
            codigo_grade_ml = values(codigo_grade_ml),
            codigo_linha_grade_ml = values(codigo_linha_grade_ml)`,
        [idAnuncio, codigoItem, nomeItem, valor, quantidade, status, atributos ? JSON.stringify(atributos) : null, permalink,
         grade.codigo_grade_ml, grade.codigo_linha_grade_ml],
    )) as { insertId: number };

    return resultadoItem.insertId || (await db.query(
        `select id_anuncio_item from anuncio_item where id_anuncio = ? and codigo_anuncio_item = ?`,
        [idAnuncio, codigoItem],
    ) as { id_anuncio_item: number }[])[0]?.id_anuncio_item;
};

// Remove itens que existiam antes mas não vieram no payload atual do ML (ex.: anúncio que mudou de
// "-UNICO" para variações, ou membro de família que saiu do grupo).
const removerItensOrfaos = async (idAnuncio: number, codigosAtuais: string[]) => {
    if (codigosAtuais.length === 0) return;
    const placeholders = codigosAtuais.map(() => "?").join(", ");
    await db.query(
        `delete from anuncio_item where id_anuncio = ? and codigo_anuncio_item not in (${placeholders})`,
        [idAnuncio, ...codigosAtuais],
    );
};

// Upsert do anúncio (pai ou único); preserva vínculos manuais (id_familia/id_produto) ao atualizar.
// Retorna o id e se foi inserido (para contabilizar inseridos/atualizados).
const upsertAnuncio = async (
    codigoAnuncio: string,
    titulo: string,
    tipo: "classico" | "premium",
    status: "ativo" | "pausado" | "encerrado",
    permalink: string | null,
    descricao: string | null,
): Promise<{ idAnuncio: number; inserido: boolean }> => {
    const existentes = (await db.query(
        `select id_anuncio from anuncio where codigo_anuncio = ?`,
        [codigoAnuncio],
    )) as { id_anuncio: number }[];

    if (existentes.length > 0) {
        const idAnuncio = existentes[0].id_anuncio;
        await db.query(
            `update anuncio set titulo_anuncio = ?, tipo_anuncio = ?, status_anuncio = ?, permalink_anuncio = ?, descricao_anuncio = ?
             where id_anuncio = ?`,
            [titulo, tipo, status, permalink, descricao, idAnuncio],
        );
        return { idAnuncio, inserido: false };
    }

    const resultado = (await db.query(
        `insert into anuncio (
            tipo_origem_anuncio, id_familia, id_produto, codigo_anuncio,
            titulo_anuncio, tipo_anuncio, status_anuncio, permalink_anuncio, descricao_anuncio
        ) values ('importado', null, null, ?, ?, ?, ?, ?, ?)`,
        [codigoAnuncio, titulo, tipo, status, permalink, descricao],
    )) as { insertId: number };
    return { idAnuncio: resultado.insertId, inserido: true };
};

// Persiste um anúncio do ML com variações NATIVAS: um anuncio_item "-VAR-{id}" por variação,
// todos compartilhando a galeria do anúncio (o ML não guarda fotos por variação nesse formato).
const persistirAnuncioComVariacoes = async (accessToken: string, anuncio: AnuncioML) => {
    const status = normalizarStatusML(anuncio.status);
    const fotos = extrairFotosML(anuncio);
    const descricao = await buscarDescricaoMercadoLivre(accessToken, anuncio.id);
    const { idAnuncio, inserido } = await upsertAnuncio(
        anuncio.id, anuncio.title, normalizarTipoAnuncio(anuncio.listing_type_id), status, anuncio.permalink, descricao || null,
    );

    const codigos: string[] = [];
    for (const variacao of anuncio.variations) {
        const codigoItem = `${anuncio.id}-VAR-${variacao.id}`;
        codigos.push(codigoItem);
        const nomeItem = variacao.attribute_combinations.map((a) => `${a.name}: ${a.value_name}`).join(" / ");
        // Formato com "variations": a grade é do anúncio, e a linha de cada variação não vem nesta
        // resposta — fica só o código da tabela, que já é o que a tela precisa mostrar.
        const idItem = await upsertAnuncioItem(
            idAnuncio, codigoItem, nomeItem, variacao.price, variacao.available_quantity, status, null, anuncio.permalink,
            { codigo_grade_ml: gradePublicadaML(anuncio).codigo_grade_ml, codigo_linha_grade_ml: null },
        );
        if (idItem) await sincronizarImagensItem(idItem, fotos);
    }
    await removerItensOrfaos(idAnuncio, codigos);

    return { idAnuncio, inserido };
};

// Persiste um anúncio-pai de família (2+ MLBs ligados pelo family_id): um anuncio_item por MLB
// membro, cada um com sua própria galeria.
const persistirAnuncioFamilia = async (accessToken: string, familyId: string, membros: AnuncioML[]) => {
    const status = statusAgregadoFamilia(membros);
    const principal = escolherCanonico(membros);
    const titulo = principal.family_name || principal.title;
    const descricao = await buscarDescricaoMercadoLivre(accessToken, principal.id);
    const { idAnuncio, inserido } = await upsertAnuncio(
        `${PREFIXO_FAMILIA}${familyId}`, titulo, normalizarTipoAnuncio(principal.listing_type_id), status, principal.permalink, descricao || null,
    );

    const codigos: string[] = [];
    for (const membro of membros) {
        codigos.push(membro.id);
        const idItem = await upsertAnuncioItem(
            idAnuncio, membro.id, montarNomeVariacaoFamilia(membro),
            membro.price, membro.available_quantity, normalizarStatusML(membro.status),
            montarAtributosVariacao(membro), membro.permalink, gradePublicadaML(membro),
        );
        if (idItem) await sincronizarImagensItem(idItem, extrairFotosML(membro));
    }
    await removerItensOrfaos(idAnuncio, codigos);

    return { idAnuncio, inserido };
};

// Persiste um anúncio sem variação: um único anuncio_item "-UNICO".
const persistirAnuncioAvulso = async (accessToken: string, anuncio: AnuncioML) => {
    const status = normalizarStatusML(anuncio.status);
    const descricao = await buscarDescricaoMercadoLivre(accessToken, anuncio.id);
    const { idAnuncio, inserido } = await upsertAnuncio(
        anuncio.id, anuncio.title, normalizarTipoAnuncio(anuncio.listing_type_id), status, anuncio.permalink, descricao || null,
    );

    const codigoItem = `${anuncio.id}-UNICO`;
    const idItem = await upsertAnuncioItem(
        idAnuncio, codigoItem, null, anuncio.price, anuncio.available_quantity, status, null, anuncio.permalink,
        gradePublicadaML(anuncio),
    );
    if (idItem) await sincronizarImagensItem(idItem, extrairFotosML(anuncio));
    await removerItensOrfaos(idAnuncio, [codigoItem]);

    return { idAnuncio, inserido };
};

export const sincronizarAnunciosML = async (
    onProgresso?: (feito: number, total: number) => void | Promise<void>,
): Promise<ResultadoSincronizacao> => {
    const accessToken = await obterTokenAcessoMercadoLivre();
    const usuario = await buscarUsuarioMercadoLivre(accessToken);
    const resultadoIds = await listarAnunciosMercadoLivre(accessToken, usuario.id);

    const ids: string[] = resultadoIds?.results ?? [];

    if (ids.length === 0) {
        return { inseridos: 0, atualizados: 0, total: 0 };
    }

    // Busca todos os anúncios (em lotes de 20) ANTES de agrupar: membros de uma mesma família podem
    // cair em lotes diferentes, então o agrupamento por family_id precisa da lista completa.
    const anuncios: AnuncioML[] = [];
    for (let i = 0; i < ids.length; i += LOTE_ML) {
        anuncios.push(...await buscarAnunciosEmLoteMercadoLivre(accessToken, ids.slice(i, i + LOTE_ML)));
    }

    // Separa quem tem variação NATIVA do ML (tratado individualmente, item "-VAR-id") de quem é
    // candidato a agrupamento por family_id (variações publicadas como MLBs separados).
    const comVariacaoNativa = anuncios.filter((a) => a.variations && a.variations.length > 0);
    const semVariacaoNativa = anuncios.filter((a) => !a.variations || a.variations.length === 0);

    // Agrupa por family_id. Nem toda família é variação: o ML usa o mesmo family_id para
    // republicações/duplicatas do mesmo produto (mesmo SKU/catálogo, sem SIZE/COLOR distinto).
    const porFamilyId = new Map<string, AnuncioML[]>();
    const avulsos: AnuncioML[] = [];
    for (const anuncio of semVariacaoNativa) {
        const familyId = anuncio.family_id != null ? String(anuncio.family_id) : null;
        if (familyId) {
            const grupo = porFamilyId.get(familyId);
            if (grupo) grupo.push(anuncio);
            else porFamilyId.set(familyId, [anuncio]);
        } else {
            avulsos.push(anuncio);
        }
    }

    // Classifica cada family_id:
    //  (A) variação real (membros diferem em SIZE/COLOR) → vira anúncio-pai. Dentro dela, dedup por
    //      combinação cor/tamanho (mantém 1 MLB por variação).
    //  (B) não-variação → desmembra em avulsos, deduplicando republicações do mesmo produto
    //      (mesmo catálogo/GTIN) e mantendo só o canônico (ativo / MLB mais novo).
    const familias = new Map<string, AnuncioML[]>();
    for (const [familyId, membros] of porFamilyId) {
        if (membros.length >= 2 && isFamiliaVariacao(membros)) {
            const unicos = [...agruparPor(membros, chaveVariacao).values()].map(escolherCanonico);
            if (unicos.length >= 2) {
                familias.set(familyId, unicos);
                continue;
            }
            // Após dedup sobrou só 1 variação distinta → trata como individual.
            avulsos.push(...unicos);
            continue;
        }
        // (B) duplicatas/individuais: um canônico por produto (catálogo/GTIN).
        for (const dups of agruparPor(membros, chaveDedup).values()) {
            avulsos.push(escolherCanonico(dups));
        }
    }

    let inseridos = 0;
    let atualizados = 0;
    const contabilizar = (inserido: boolean) => { if (inserido) inseridos++; else atualizados++; };

    // Progresso: cada unidade processada (anúncio nativo, família ou avulso) avança a barra.
    // É a etapa mais lenta (1 requisição de descrição por unidade), então reflete bem o andamento.
    const totalUnidades = comVariacaoNativa.length + familias.size + avulsos.length;
    let feito = 0;
    const avancar = async () => { feito++; await onProgresso?.(feito, totalUnidades); };
    await onProgresso?.(0, totalUnidades);

    // 1) Anúncios com variação nativa do ML: um item "-VAR-id" por variação.
    for (const anuncio of comVariacaoNativa) {
        const { inserido } = await persistirAnuncioComVariacoes(accessToken, anuncio);
        contabilizar(inserido);
        await avancar();
    }

    // 2) Famílias (2+ MLBs): um anúncio-pai e um item por MLB (cada um é uma variação tamanho/cor).
    for (const [familyId, membros] of familias) {
        const { inserido } = await persistirAnuncioFamilia(accessToken, familyId, membros);
        contabilizar(inserido);
        await avancar();
    }

    // 3) Avulsos (sem variação nativa e sem família com 2+ membros): item único "-UNICO".
    for (const anuncio of avulsos) {
        const { inserido } = await persistirAnuncioAvulso(accessToken, anuncio);
        contabilizar(inserido);
        await avancar();
    }

    // Remove anúncios importados obsoletos: encerrados no ML ou que mudaram de forma de agrupamento
    // (ex.: MLB que era avulso e agora virou item de um pai "FAM-..."). Vínculos manuais em anúncios
    // não-importados não são afetados. anuncio_item cai em cascata.
    const codigosValidos = [
        ...comVariacaoNativa.map((a) => a.id),
        ...[...familias.keys()].map((f) => `${PREFIXO_FAMILIA}${f}`),
        ...avulsos.map((a) => a.id),
    ];
    if (codigosValidos.length > 0) {
        const placeholders = codigosValidos.map(() => "?").join(", ");
        // Anúncios com venda registrada ficam de fora da limpeza: eles são justamente os
        // encerrados que o /items/search não devolve mais e que só existem aqui porque uma venda os
        // trouxe (ver importarAnuncioVendidoML). Apagá-los tiraria a venda do financeiro — e nem
        // chegaria a acontecer, porque o cascade em anuncio_item esbarra no FK de venda_item.
        await db.query(
            `delete from anuncio
             where tipo_origem_anuncio = 'importado'
               and codigo_anuncio not in (${placeholders})
               and not exists (
                   select 1 from venda_item vi
                   join anuncio_item ai on ai.id_anuncio_item = vi.id_anuncio_item
                   where ai.id_anuncio = anuncio.id_anuncio
               )`,
            codigosValidos,
        );
    }

    return { inseridos, atualizados, total: inseridos + atualizados };
};

// Importa um único anúncio do ML sob demanda, disparado por uma venda dele. Existe porque o
// GET /users/{id}/items/search não devolve anúncios encerrados (nesta conta, status=closed volta
// zero resultados), então a maior parte dos pedidos históricos aponta para MLBs que a sincronização
// de anúncios nunca traz. Sem isso a venda chegaria sem nada a que se ligar e seria descartada —
// era o motivo de o financeiro enxergar 8 de 350 vendas.
export const importarAnuncioVendidoML = async (codigoMLB: string): Promise<boolean> => {
    const accessToken = await obterTokenAcessoMercadoLivre();
    const [anuncio] = await buscarAnunciosEmLoteMercadoLivre(accessToken, [codigoMLB]);
    if (!anuncio) return false;

    // Sem agrupamento por família aqui: o pai só faria sentido com todos os membros em mãos, e o
    // que interessa é existir o item que a venda referencia. Se a sincronização completa rodar
    // depois e reagrupar esse MLB, o upsert por código cuida da migração.
    if (anuncio.variations && anuncio.variations.length > 0) {
        await persistirAnuncioComVariacoes(accessToken, anuncio);
    } else {
        await persistirAnuncioAvulso(accessToken, anuncio);
    }

    return true;
};

// ======================= DETALHE / EDIÇÃO =======================

// Retorna um anúncio local com seus itens (variações) para preencher a tela de edição.
export const buscarAnuncioDetalhe = async (idAnuncio: number): Promise<AnuncioComItens> => {
    const anuncios = (await db.query(
        `select
            id_anuncio, tipo_origem_anuncio, id_familia, id_produto, codigo_anuncio,
            titulo_anuncio, tipo_anuncio, descricao_anuncio, status_anuncio, permalink_anuncio
        from anuncio where id_anuncio = ?`,
        [idAnuncio],
    )) as Anuncio[];

    const anuncio = anuncios[0];
    if (!anuncio) {
        throw { status: 404, message: "Anúncio não encontrado" };
    }

    const itensBrutos = (await db.query(
        `select
            ai.id_anuncio_item, ai.id_anuncio, ai.id_produto, ai.codigo_anuncio_item,
            ai.nome_anuncio_item, ai.valor_venda_anuncio_item, ai.quantidade_anuncio_item,
            ai.status_anuncio_item, ai.atributos_anuncio_item, ai.permalink_anuncio_item,
            ai.codigo_grade_ml, ai.codigo_linha_grade_ml
        from anuncio_item ai
        where ai.id_anuncio = ?
        order by ai.id_anuncio_item asc`,
        [idAnuncio],
    )) as AnuncioItem[];

    // Galeria: cada item tem a sua própria (é assim que o ML modela — o anúncio-pai não tem
    // imagens, quem tem são os MLBs/variações). Nada de deduplicar entre itens: duas variações
    // podem legitimamente usar a mesma foto, e fundir tudo numa lista só foi o bug relatado —
    // a tela mostrava a foto de uma variação como se fosse de todas.
    const imagensBrutas = itensBrutos.length > 0
        ? ((await db.query(
            `select img.id_imagem, img.url_imagem, img.ordem_exibicao_imagem, img.id_anuncio_item
             from imagem img
             join anuncio_item ai on ai.id_anuncio_item = img.id_anuncio_item
             where ai.id_anuncio = ?
             order by img.id_anuncio_item asc, img.ordem_exibicao_imagem asc, img.id_imagem asc`,
            [idAnuncio],
        )) as (ImagemAnuncio & { id_anuncio_item: number })[])
        : [];

    const imagensPorItem = new Map<number, ImagemAnuncio[]>();
    for (const img of imagensBrutas) {
        const lista = imagensPorItem.get(img.id_anuncio_item) ?? [];
        lista.push({ id_imagem: img.id_imagem, url_imagem: img.url_imagem, ordem_exibicao_imagem: lista.length });
        imagensPorItem.set(img.id_anuncio_item, lista);
    }

    const itens: AnuncioItem[] = itensBrutos.map((item) => ({
        ...item,
        imagens: imagensPorItem.get(item.id_anuncio_item) ?? [],
    }));

    return { ...anuncio, itens };
};

// Verifica no ML se o anúncio (ou, em anúncio de família, algum de seus MLBs membros/variações)
// já teve alguma venda. A partir da primeira venda o ML congela title, condition e buying_mode.
// Não bloqueia mais o nome: no modelo User Products o que se edita é o family_name, e esse o ML
// aceita mesmo com venda — ele recalcula o title derivado. O dado continua sendo exposto na tela
// (possui_venda_anuncio) porque muda o que ainda dá para mexer no anúncio.
export const anuncioPossuiVenda = async (detalhe: AnuncioComItens): Promise<boolean> => {
    if (detalhe.tipo_origem_anuncio !== "importado" || !/^MLB/i.test(detalhe.codigo_anuncio)) {
        return false;
    }

    const codigos = isAnuncioFamilia(detalhe.codigo_anuncio)
        ? detalhe.itens.filter((i) => isCodigoMLB(i.codigo_anuncio_item)).map((i) => i.codigo_anuncio_item)
        : [detalhe.codigo_anuncio];

    if (codigos.length === 0) return false;

    const accessToken = await obterTokenAcessoMercadoLivre();
    const anunciosML = await buscarAnunciosEmLoteMercadoLivre(accessToken, codigos);

    return anunciosML.some(
        (a) => (a.sold_quantity ?? 0) > 0 || (a.variations ?? []).some((v) => (v.sold_quantity ?? 0) > 0),
    );
};

// ======================= CRIAÇÃO =======================

// Mapeia o tipo de anúncio local para o listing_type_id aceito pelo ML na criação. Valores
// baseados no que normalizarTipoAnuncio já lê de volta do ML (linha acima) — não confirmados
// contra a documentação oficial ao vivo (bloqueada por Cloudflare nesta sessão, ver
// documentação/referencias-api-mercado-livre/). Validar com uma conta de teste antes de produção.
const TIPO_ANUNCIO_PARA_LISTING_TYPE: Record<"classico" | "premium", string> = {
    classico: "gold_special",
    premium: "gold_pro",
};

// Busca a categoria local (com codigo_categoria_ml) e seus atributos (obrigatorio/variante),
// mesma informação exposta por GET /api/categorias/:id (controllers/categorias.ts).
const buscarCategoriaParaAnuncio = async (idCategoria: number) => {
    const categorias = (await db.query(
        `select id_categoria, codigo_categoria_ml, nome_categoria from categoria where id_categoria = ?`,
        [idCategoria],
    )) as { id_categoria: number; codigo_categoria_ml: string | null; nome_categoria: string }[];

    const categoria = categorias[0];
    if (!categoria) throw { status: 400, message: "Categoria do produto não encontrada" };
    if (!categoria.codigo_categoria_ml) {
        throw { status: 400, message: `Categoria "${categoria.nome_categoria}" não tem código do Mercado Livre configurado` };
    }

    const atributos = (await db.query(
        `select a.id_atributo, a.nome_atributo, a.codigo_atributo_ml,
                ca.obrigatorio_categoria_atributo, ca.permite_variacao_categoria_atributo,
                ca.variante_categoria_atributo
         from categoria_atributo ca
         join atributo a on a.id_atributo = ca.id_atributo
         where ca.id_categoria = ?
         order by ca.ordem_categoria_atributo asc`,
        [idCategoria],
    )) as {
        id_atributo: number;
        nome_atributo: string;
        codigo_atributo_ml: string | null;
        obrigatorio_categoria_atributo: number | boolean;
        permite_variacao_categoria_atributo: number | boolean;
        variante_categoria_atributo: number | boolean;
    }[];

    return { categoria, atributos };
};

// Tarifa que o ML cobrará por uma venda deste preço/tipo, consultada na hora. Substitui o
// percentual chumbado que a tela usava: ele não acompanhava mudança de tarifa nem variação por
// categoria, e ignorava a parcela fixa por unidade — o que inflava a margem exibida nos itens
// baratos, justamente onde ela é mais apertada.
export const consultarTarifaAnuncio = async (
    preco: number,
    tipoAnuncio: "classico" | "premium",
    idCategoria?: number | null,
) => {
    if (!Number.isFinite(preco) || preco <= 0) {
        throw { status: 400, message: "Informe um preço maior que zero" };
    }

    let codigoCategoriaML: string | null = null;
    if (idCategoria) {
        const linhas = (await db.query(
            `select codigo_categoria_ml from categoria where id_categoria = ?`,
            [idCategoria],
        )) as { codigo_categoria_ml: string | null }[];
        codigoCategoriaML = linhas[0]?.codigo_categoria_ml ?? null;
    }

    const accessToken = await obterTokenAcessoMercadoLivre();
    const { tarifa, detalhes } = (await buscarTarifaMercadoLivre(
        accessToken,
        preco,
        TIPO_ANUNCIO_PARA_LISTING_TYPE[tipoAnuncio],
        codigoCategoriaML,
    )) as { tarifa: number; detalhes: unknown };

    return { preco, tipo_anuncio: tipoAnuncio, tarifa, detalhes };
};

// A listagem de anúncios precisa da tarifa de uma página inteira de uma vez para mostrar a margem
// ao lado do preço. Consultar uma a uma pelo /tarifa seria uma requisição ao ML por linha a cada
// abertura da tela, então aqui as combinações repetidas colapsam (preço/tipo/categoria iguais = uma
// consulta só) e o resultado fica em memória por um tempo: tarifa do ML muda de mês em mês, não de
// minuto em minuto.
const CACHE_TARIFA_MS = 60 * 60 * 1000;
const MAX_COMBOS_TARIFA = 60;
const cacheTarifas = new Map<string, { tarifa: number; expiraEm: number }>();

export type ComboTarifa = {
    preco: number;
    tipo_anuncio: "classico" | "premium";
    id_categoria: number | null;
};

export const consultarTarifasEmLote = async (
    combos: ComboTarifa[],
): Promise<{ chave: string; tarifa: number }[]> => {
    const unicos = new Map<string, ComboTarifa>();
    for (const combo of combos) {
        if (!Number.isFinite(combo.preco) || combo.preco <= 0) continue;
        if (combo.tipo_anuncio !== "classico" && combo.tipo_anuncio !== "premium") continue;
        unicos.set(`${combo.preco}|${combo.tipo_anuncio}|${combo.id_categoria ?? ""}`, combo);
    }

    if (unicos.size === 0) return [];
    if (unicos.size > MAX_COMBOS_TARIFA) {
        throw { status: 400, message: `Consulte no máximo ${MAX_COMBOS_TARIFA} tarifas por vez` };
    }

    const agora = Date.now();
    const resultado: { chave: string; tarifa: number }[] = [];
    const pendentes: [string, ComboTarifa][] = [];

    for (const [chave, combo] of unicos) {
        const emCache = cacheTarifas.get(chave);
        if (emCache && emCache.expiraEm > agora) resultado.push({ chave, tarifa: emCache.tarifa });
        else pendentes.push([chave, combo]);
    }

    if (pendentes.length === 0) return resultado;

    const accessToken = await obterTokenAcessoMercadoLivre();

    const categoriasML = new Map<number, string | null>();
    const idsCategoria = [...new Set(pendentes.map(([, c]) => c.id_categoria).filter((id): id is number => id != null))];
    if (idsCategoria.length > 0) {
        const linhas = (await db.query(
            `select id_categoria, codigo_categoria_ml from categoria where id_categoria in (?)`,
            [idsCategoria],
        )) as { id_categoria: number; codigo_categoria_ml: string | null }[];
        for (const linha of linhas) categoriasML.set(linha.id_categoria, linha.codigo_categoria_ml);
    }

    const consultadas = await Promise.all(
        pendentes.map(async ([chave, combo]) => {
            const { tarifa } = (await buscarTarifaMercadoLivre(
                accessToken,
                combo.preco,
                TIPO_ANUNCIO_PARA_LISTING_TYPE[combo.tipo_anuncio],
                combo.id_categoria != null ? categoriasML.get(combo.id_categoria) ?? null : null,
            )) as { tarifa: number };
            cacheTarifas.set(chave, { tarifa, expiraEm: Date.now() + CACHE_TARIFA_MS });
            return { chave, tarifa };
        }),
    );

    return [...resultado, ...consultadas];
};

// Garante que o produto tem valor preenchido para todo atributo obrigatório da categoria e que
// esse atributo tem código do ML configurado (sem isso não há como publicar). Lança 400 com os
// nomes faltantes, listados de uma vez (evita o usuário descobrir um por um).
const validarAtributosObrigatorios = (
    atributosCategoria: Awaited<ReturnType<typeof buscarCategoriaParaAnuncio>>["atributos"],
    atributosProduto: { id_atributo: number; valor: string }[],
    rotuloProduto: string,
) => {
    const valoresPorAtributo = new Map(atributosProduto.map((a) => [a.id_atributo, a.valor]));
    const faltando: string[] = [];

    for (const attr of atributosCategoria) {
        if (!attr.obrigatorio_categoria_atributo) continue;
        const valor = valoresPorAtributo.get(attr.id_atributo);
        if (!valor || !attr.codigo_atributo_ml) faltando.push(attr.nome_atributo);
    }

    if (faltando.length > 0) {
        throw {
            status: 400,
            message: `${rotuloProduto}: preencha os atributos obrigatórios da categoria antes de anunciar: ${faltando.join(", ")}`,
        };
    }
};

// Regras do ML para um grupo de variações que ele NÃO recusa na publicação. No modelo User
// Products cada variação é um POST /items independente: o ML responde 200 para cada um e só depois
// tenta agrupá-los pelo family_name. Quando o agrupamento não é possível, nada falha — os itens
// simplesmente ficam no ar soltos, como anúncios sem relação, concorrendo entre si. Como o erro não
// volta pela API, a checagem tem de ser feita aqui, antes de publicar:
//
// - Família com mais de um membro precisa de ao menos um atributo de variação, senão não há o que
//   diferencie um irmão do outro.
// - O atributo de variação tem de ser um que o ML aceite variando nessa categoria
//   (permite_variacao_categoria_atributo, vindo da tag allow_variations na importação) e ter código
//   do ML. Marcar "Cor" numa categoria que só varia por "Tamanho" é exatamente o caso que sobe solto.
// - Todos os membros precisam preencher os MESMOS atributos de variação: variação sem o valor não
//   entra no grupo.
// - Cada combinação de valores precisa ser única. Duas variações "Azul / 40" viram dois anúncios
//   idênticos disputando a mesma busca.
const validarVariacoesFamilia = (
    atributosCategoria: Awaited<ReturnType<typeof buscarCategoriaParaAnuncio>>["atributos"],
    membros: { produto: { nome_produto: string }; atributos: { id_atributo: number; valor: string }[] }[],
) => {
    const variantes = atributosCategoria.filter((a) => a.variante_categoria_atributo);

    if (membros.length > 1 && variantes.length === 0) {
        throw {
            status: 400,
            message:
                "Nenhum atributo da categoria está marcado como variação. Sem ele o Mercado Livre publica cada produto " +
                "como um anúncio solto, em vez de agrupá-los. Marque o atributo que diferencia os produtos (Cor, Tamanho...) " +
                "na categoria.",
        };
    }

    const naoVariaveis = variantes.filter(
        (a) => !a.codigo_atributo_ml || !a.permite_variacao_categoria_atributo,
    );
    if (naoVariaveis.length > 0) {
        throw {
            status: 400,
            message:
                `O Mercado Livre não aceita variação por ${naoVariaveis.map((a) => a.nome_atributo).join(", ")} nesta categoria. ` +
                "Publicar assim não dá erro: os produtos sobem como anúncios separados, sem virar uma família. " +
                "Reimporte os atributos da categoria e marque como variação um atributo que o Mercado Livre aceite.",
        };
    }

    const combinacoes = new Map<string, string[]>();

    for (const m of membros) {
        const valores = new Map(m.atributos.map((a) => [a.id_atributo, a.valor]));

        const faltando = variantes
            .filter((v) => !(valores.get(v.id_atributo) ?? "").trim())
            .map((v) => v.nome_atributo);
        if (faltando.length > 0) {
            throw {
                status: 400,
                message: `${m.produto.nome_produto}: preencha os atributos de variação antes de anunciar a família: ${faltando.join(", ")}. Todas as variações precisam usar os mesmos atributos.`,
            };
        }

        const chave = variantes
            .map((v) => `${v.nome_atributo}: ${(valores.get(v.id_atributo) as string).trim().toLowerCase()}`)
            .join(" / ");
        combinacoes.set(chave, [...(combinacoes.get(chave) ?? []), m.produto.nome_produto]);
    }

    const repetidas = [...combinacoes.entries()].filter(([, produtos]) => produtos.length > 1);
    if (repetidas.length > 0) {
        const detalhe = repetidas.map(([chave, produtos]) => `${produtos.join(" e ")} (${chave})`).join("; ");
        throw {
            status: 400,
            message: `Duas variações não podem ter a mesma combinação de atributos: ${detalhe}. Ajuste os atributos dos produtos ou anuncie-os separadamente.`,
        };
    }
};

// Estoque ainda não comprometido com outro anúncio local ativo/pausado deste produto. Só considera
// anúncios criados por este fluxo (id_produto é sempre null em anúncios importados via sync).
const estoqueDisponivelProduto = async (idProduto: number, quantidadeTotal: number): Promise<number> => {
    const reservado = (await db.query(
        `select coalesce(sum(ai.quantidade_anuncio_item), 0) as reservado
         from anuncio_item ai
         join anuncio a on a.id_anuncio = ai.id_anuncio
         where ai.id_produto = ? and a.status_anuncio in ('ativo', 'pausado')`,
        [idProduto],
    )) as { reservado: number }[];

    return quantidadeTotal - Number(reservado[0]?.reservado ?? 0);
};

// SKU rastreável: um produto só pode ter um item ativo/pausado por vez, seja como anúncio único
// (id_produto na raiz) ou como variação de família (id_produto no anuncio_item) — novo anúncio
// para o mesmo produto exige encerrar ou editar o existente, não duplicar publicação.
const verificarSkuDisponivel = async (idProduto: number, rotuloProduto: string) => {
    const existentes = (await db.query(
        `select 1
         from anuncio_item ai
         join anuncio a on a.id_anuncio = ai.id_anuncio
         where ai.id_produto = ? and a.status_anuncio in ('ativo', 'pausado')
         limit 1`,
        [idProduto],
    )) as unknown[];

    if (existentes.length > 0) {
        throw { status: 400, message: `${rotuloProduto}: já existe um anúncio ativo ou pausado para este produto` };
    }
};

// Atributos do tipo number_unit (ex.: UNIT_VOLUME) exigem o valor com a unidade junto no
// value_name, ex. "100 mL" — só o número é rejeitado/mal interpretado pelo ML. A unidade vem do
// atributo.id_unidade, preenchido na importação a partir do default_unit do ML (ver
// controllers/categorias.ts). Não duplica a unidade se o valor já foi digitado com ela.
const formatarValorAtributoML = (valor: string, nomeUnidade: string | null): string => {
    const valorLimpo = valor.trim();
    if (!nomeUnidade || valorLimpo.toLowerCase().endsWith(nomeUnidade.toLowerCase())) return valorLimpo;
    return `${valorLimpo} ${nomeUnidade}`;
};

// Monta o array "attributes" do payload do ML a partir dos atributos preenchidos no produto,
// incluindo SELLER_SKU para manter o SKU local rastreável dentro do próprio anúncio no ML.
// Converte os atributos preenchidos do produto (que têm código do ML) para o formato aceito pelo
// ML em "attributes"/"attribute_combinations". Sem SKU — quem precisa de SELLER_SKU o inclui à parte
// (nível do item para produto único, por variação para família — SKUs diferentes por variação).
const mapearAtributosML = (
    atributosProduto: { codigo_atributo_ml: string | null; valor: string; nome_unidade: string | null }[],
): { id: string; value_name: string }[] =>
    atributosProduto
        .filter((a) => a.codigo_atributo_ml)
        .map((a) => ({ id: a.codigo_atributo_ml as string, value_name: formatarValorAtributoML(a.valor, a.nome_unidade) }));

// Medidas da embalagem no formato que o ML espera: SELLER_PACKAGE_* são atributos number_unit, com
// value_name "30 cm" / "500 g". Ficam em colunas de `produto` porque são do produto físico, não da
// categoria — o ML as devolve entre os atributos da categoria, mas a medida do pacote não muda de
// produto para produto por causa da categoria.
//
// Não são cobradas aqui: o ML só as exige em parte das categorias (o fluxo Mercado Envios que pede
// dimensão), e inventar uma obrigação local bloquearia a publicação onde ele não pediria nada. Quem
// diz se faltam é o POST /items/validate, que agora roda antes de toda publicação.
const atributosEmbalagemML = (produto: {
    altura_embalagem_produto: number | null;
    largura_embalagem_produto: number | null;
    comprimento_embalagem_produto: number | null;
    peso_embalagem_produto: number | null;
}): { id: string; value_name: string }[] => {
    const medidas: [string, number | null, string][] = [
        ["SELLER_PACKAGE_HEIGHT", produto.altura_embalagem_produto, "cm"],
        ["SELLER_PACKAGE_WIDTH", produto.largura_embalagem_produto, "cm"],
        ["SELLER_PACKAGE_LENGTH", produto.comprimento_embalagem_produto, "cm"],
        ["SELLER_PACKAGE_WEIGHT", produto.peso_embalagem_produto, "g"],
    ];

    return medidas
        .filter(([, valor]) => valor != null && Number(valor) > 0)
        .map(([id, valor, unidade]) => ({ id, value_name: `${Number(valor)} ${unidade}` }));
};

// Avisos que o ML devolve na validação não reprovam o anúncio (ver validarAnuncioMercadoLivre),
// mas dizem o que ele vai mudar por conta própria — frete grátis obrigatório, atributo ignorado.
// Sem repetição, porque na família o mesmo aviso vem uma vez por membro.
const sufixoAvisosValidacao = (avisos: AvisoMercadoLivre[]): string => {
    const mensagens = [...new Set(avisos.map((a) => a.mensagem))];
    return mensagens.length > 0 ? ` Avisos do Mercado Livre: ${mensagens.join(" | ")}` : "";
};

// Os mesmos avisos, agora para quem publicou de verdade: o anúncio subiu, mas o ML mexeu em algo.
const avisosParaTela = (avisos: AvisoMercadoLivre[]): string[] =>
    [...new Set(avisos.map((a) => `Mercado Livre: ${a.mensagem}`))];

// ==================== TABELA DE MEDIDAS (GUIA DE TAMANHOS) ====================
//
// Categoria de moda não publica sem apontar para uma tabela de medidas da conta: SIZE_GRID_ID no
// item e SIZE_GRID_ROW_ID na linha do tamanho daquela variação. Os dois atributos não vêm com tag
// "required" em GET /categories/{id}/attributes (SIZE_GRID_ID vem sem tag nenhuma e
// SIZE_GRID_ROW_ID vem "hidden"), então não são importados para a categoria local nem aparecem no
// cadastro — quem cobra é o ML na publicação, com "Attribute [SIZE_GRID_ID] is missing". Por isso
// a grade é resolvida aqui, na hora de publicar, e não como atributo de categoria.
//
// Confirmado contra a conta em 09/09/2026 (POST /items/validate): sem os dois o ML reprova; com os
// dois o erro some. Ver seção 12 de documentação/referencias-api-mercado-livre/regras-e-uso-da-api.md.

const ATRIBUTO_GRADE_ML = "SIZE_GRID_ID";
const ATRIBUTO_LINHA_GRADE_ML = "SIZE_GRID_ROW_ID";
const ATRIBUTO_TAMANHO_ML = "SIZE";

export type LinhaGradeAnuncio = {
    codigo_linha_grade_ml: string;
    tamanho: string | null;
    // Medidas da linha ("Contorno do quadril 88 cm - 91 cm"), só para o usuário reconhecer a linha
    // certa quando duas grades têm os mesmos tamanhos.
    descricao: string | null;
};

export type GradeAnuncio = {
    codigo_grade_ml: string;
    nome_grade: string;
    linhas: LinhaGradeAnuncio[];
};

export type SituacaoGradeAnuncio = {
    exige_grade: boolean;
    dominio_ml: string | null;
    // Atributos que o ML usa para filtrar as grades da conta (tag grid_filter — em Calças, Marca e
    // Gênero), já com o valor lido do produto. Quem não estiver preenchido aparece em
    // filtros_faltando: sem ele o POST /catalog/charts/search responde 400.
    filtros: { codigo_atributo_ml: string; nome_atributo: string; valor: string }[];
    filtros_faltando: string[];
    grades: GradeAnuncio[];
    // Tabela sugerida para estes produtos: a usada da última vez nesta modelagem. Null quando não
    // há histórico, ou quando a tabela preferida não está mais na conta (excluída no ML).
    grade_preferida: { codigo_grade_ml: string; origem: "familia" | "produto" } | null;
};

// ---- Tabela preferida da modelagem (grade_preferida_ml) ----
//
// A escolha certa não é do produto nem do gênero: é da modelagem. Skinny e wide leg no mesmo
// tamanho 40 têm larguras diferentes, então cada modelagem quer a sua tabela. No sistema a
// modelagem é a família; para o produto avulso, que não tem família, é o próprio produto. Uma linha
// só, com id_familia OU id_produto, em vez de uma coluna em cada tabela — assim a regra de
// resolução mora num lugar só e não diverge entre os dois caminhos.

const buscarGradePreferida = async (
    idsProdutos: number[],
    dominio: string,
): Promise<{ codigo_grade_ml: string; origem: "familia" | "produto" } | null> => {
    if (idsProdutos.length === 0) return null;

    const marcadores = idsProdutos.map(() => "?").join(", ");
    // A família ganha do produto: quando o produto pertence a uma, é a família que descreve a
    // modelagem. A preferência do produto é o caso do avulso — e serve de exceção para o membro que
    // realmente usa outra tabela.
    const linhas = (await db.query(
        `select gp.codigo_grade_ml,
                case when gp.id_produto is null then 'familia' else 'produto' end as origem
           from grade_preferida_ml gp
          where gp.dominio_ml = ?
            and (gp.id_produto in (${marcadores})
                 or gp.id_familia in (select p.id_familia from produto p
                                       where p.id_produto in (${marcadores}) and p.id_familia is not null))
          order by origem desc`,
        [dominio, ...idsProdutos, ...idsProdutos],
    )) as { codigo_grade_ml: string; origem: "familia" | "produto" }[];

    // order by origem desc: "produto" antes de "familia" no alfabeto invertido.
    return linhas[0] ?? null;
};

// Registra a escolha depois de a publicação dar certo. Silencia qualquer falha de propósito: o
// anúncio já está no ar, e uma sugestão que não foi salva custa um clique da próxima vez — muito
// menos do que um erro depois de publicado, que o usuário não teria como interpretar.
const registrarGradePreferida = async (
    accessToken: string,
    codigoCategoriaML: string,
    origem: { tipo: "familia"; id: number } | { tipo: "produto"; id: number },
    codigoGrade: string | null | undefined,
): Promise<void> => {
    if (!codigoGrade) return;
    try {
        const dominio = await buscarDominioCategoriaMercadoLivre(accessToken, codigoCategoriaML);
        if (dominio) await salvarGradePreferida(origem, dominio, codigoGrade);
    } catch {
        // Sugestão não é dado crítico.
    }
};

// Grava depois de publicar, nunca antes: o que interessa é o que o ML aceitou. Sem transação
// própria porque a sugestão não é dado crítico — falhar aqui não pode derrubar um anúncio que já
// está publicado, e é por isso que quem chama engole o erro.
export const salvarGradePreferida = async (
    origem: { tipo: "familia"; id: number } | { tipo: "produto"; id: number },
    dominio: string,
    codigoGrade: string,
): Promise<void> => {
    const coluna = origem.tipo === "familia" ? "id_familia" : "id_produto";
    await db.query(
        `insert into grade_preferida_ml (${coluna}, dominio_ml, codigo_grade_ml)
         values (?, ?, ?)
         on duplicate key update codigo_grade_ml = values(codigo_grade_ml)`,
        [origem.id, dominio, codigoGrade],
    );
};

// Lê da ficha da categoria no ML se ela usa guia de tamanhos e quais atributos filtram as grades.
const analisarGradeCategoriaML = async (accessToken: string, codigoCategoriaML: string) => {
    const atributosML = await buscarAtributosCategoriaMercadoLivre(accessToken, codigoCategoriaML);

    // O atributo com grid_template_required (em roupa, o Gênero) é o que define a variante da
    // tabela: cada valor dele é uma tabela diferente na conta. Os valores vêm daqui porque a ficha
    // do domínio só responde quando já se manda um valor escolhido.
    const template = atributosML.find((a) => a.tags?.grid_template_required);

    return {
        exigeGrade: atributosML.some((a) => a.id === ATRIBUTO_GRADE_ML),
        filtros: atributosML
            .filter((a) => a.tags?.grid_filter && !a.tags?.hidden && !a.tags?.read_only)
            .map((a) => ({ codigo_atributo_ml: a.id, nome_atributo: a.name })),
        template: template
            ? {
                  codigo_atributo_ml: template.id,
                  nome_atributo: template.name,
                  valores: (template.values ?? []).map((v) => v.name).filter(Boolean),
              }
            : null,
    };
};

const valorAtributoProduto = (
    atributos: { codigo_atributo_ml: string | null; valor: string }[],
    codigoML: string,
): string => (atributos.find((a) => a.codigo_atributo_ml === codigoML)?.valor ?? "").trim();

// O nome da linha para a tela: o tamanho da etiqueta (SIZE) mais as medidas que a grade guarda.
const descreverLinhaGrade = (linha: LinhaGradeMercadoLivre): LinhaGradeAnuncio => {
    const valorDe = (id: string) =>
        (linha.attributes?.find((a) => a.id === id)?.values?.[0]?.name ?? "").trim() || null;

    const medidas = (linha.attributes ?? [])
        .filter((a) => a.id !== ATRIBUTO_TAMANHO_ML && a.id !== "FILTRABLE_SIZE")
        .map((a) => `${a.name ?? a.id}: ${(a.values ?? []).map((v) => v.name).filter(Boolean).join(", ")}`)
        .filter((t) => !t.endsWith(": "));

    return {
        codigo_linha_grade_ml: String(linha.id),
        tamanho: valorDe(ATRIBUTO_TAMANHO_ML),
        descricao: medidas.length > 0 ? medidas.join(" · ") : null,
    };
};

const normalizarGrade = (grade: GradeMercadoLivre): GradeAnuncio => ({
    codigo_grade_ml: String(grade.id),
    nome_grade: grade.names?.MLB ?? Object.values(grade.names ?? {})[0] ?? `Tabela ${grade.id}`,
    linhas: (grade.rows ?? []).map(descreverLinhaGrade),
});

// Situação da tabela de medidas para um produto (ou para os membros de uma família, que precisam
// compartilhar a mesma grade): se a categoria exige, quais filtros o ML vai pedir, o que falta
// preencher no produto e quais grades a conta já tem. É o que a tela de criação consulta antes de
// publicar — e o mesmo caminho que a publicação repete para validar.
// Contexto que todas as operações de tabela de medidas precisam: a categoria dos produtos, o
// domínio de catálogo (a tabela é do domínio, não da categoria — "MLB-PANTS" serve todas as
// categorias de calça) e os filtros que o ML vai exigir, já com o valor lido do produto.
const contextoGradeProduto = async (idsProdutos: number[]) => {
    if (idsProdutos.length === 0) throw { status: 400, message: "Informe ao menos um produto" };

    const produtos = await Promise.all(
        idsProdutos.map(async (id) => {
            const produto = await buscarProdutoParaAnuncio(id);
            if (!produto) throw { status: 404, message: `Produto ${id} não encontrado` };
            return { produto, atributos: await buscarAtributosProdutoML(id) };
        }),
    );

    const idCategoria = produtos[0].produto.id_categoria;
    if (produtos.some((p) => p.produto.id_categoria !== idCategoria)) {
        throw { status: 400, message: "Todos os produtos precisam estar na mesma categoria" };
    }

    const { categoria } = await buscarCategoriaParaAnuncio(idCategoria);
    const accessToken = await obterTokenAcessoMercadoLivre();
    const { exigeGrade, filtros, template } = await analisarGradeCategoriaML(accessToken, categoria.codigo_categoria_ml as string);

    const dominio = exigeGrade
        ? await buscarDominioCategoriaMercadoLivre(accessToken, categoria.codigo_categoria_ml as string)
        : null;

    if (exigeGrade && !dominio) {
        throw {
            status: 502,
            message: `O Mercado Livre não informou o domínio de catálogo da categoria "${categoria.nome_categoria}", necessário para buscar as tabelas de medidas.`,
        };
    }

    // Os filtros valem para o grupo inteiro: numa família, dois membros com marcas diferentes
    // pediriam grades diferentes, e o ML publica uma grade por User Product.
    const filtrosComValor = filtros.map((f) => {
        const valores = new Set(produtos.map((p) => valorAtributoProduto(p.atributos, f.codigo_atributo_ml)));
        if (valores.size > 1) {
            throw {
                status: 400,
                message: `Os produtos têm valores diferentes em "${f.nome_atributo}". A tabela de medidas do Mercado Livre é uma só para o anúncio inteiro, então esse atributo precisa ser igual em todas as variações.`,
            };
        }
        return { ...f, valor: [...valores][0] ?? "" };
    });

    return {
        accessToken,
        categoria,
        exigeGrade,
        template,
        dominio: (dominio ?? "") as string,
        siteId: (dominio ?? "MLB-").split("-")[0] || "MLB",
        filtros: filtrosComValor,
    };
};

export const buscarSituacaoGradeAnuncio = async (idsProdutos: number[]): Promise<SituacaoGradeAnuncio> => {
    const { accessToken, exigeGrade, dominio, filtros } = await contextoGradeProduto(idsProdutos);

    if (!exigeGrade) {
        return { exige_grade: false, dominio_ml: null, filtros: [], filtros_faltando: [], grades: [], grade_preferida: null };
    }

    const faltando = filtros.filter((f) => !f.valor).map((f) => f.nome_atributo);
    if (faltando.length > 0) {
        return { exige_grade: true, dominio_ml: dominio, filtros, filtros_faltando: faltando, grades: [], grade_preferida: null };
    }

    const usuario = (await buscarUsuarioMercadoLivre(accessToken)) as { id: number };
    const grades = await buscarGradesMercadoLivre(accessToken, {
        dominio,
        sellerId: usuario.id,
        filtros: filtros.map((f) => ({ id: f.codigo_atributo_ml, valor: f.valor })),
    });

    const disponiveis = grades.map(normalizarGrade);

    // A preferência só vale se a tabela ainda existir na conta: excluída no ML, a sugestão viraria
    // uma escolha inválida que só apareceria como erro na publicação.
    const preferida = await buscarGradePreferida(idsProdutos, dominio);
    const grade_preferida = preferida && disponiveis.some((g) => g.codigo_grade_ml === preferida.codigo_grade_ml)
        ? preferida
        : null;

    return { exige_grade: true, dominio_ml: dominio, filtros, filtros_faltando: [], grades: disponiveis, grade_preferida };
};

// ---- Criação de tabela de medidas na conta (o ML não tem edição de linha nem exclusão) ----

export type ColunaGrade = {
    codigo_atributo_ml: string;
    nome_atributo: string;
    // "Contorno do quadril" para o par FROM/TO, que a ficha traz como dois atributos irmãos.
    rotulo: string;
    obrigatorio: boolean;
    // BODY_MEASURE (medida do corpo) ou CLOTHING_MEASURE (medida da peça); ausente no tamanho.
    tipo_medida: string | null;
    unidade: string | null;
    // Lista fechada, quando o ML só aceita valores dele (é o caso das "Equivalências" de tamanho).
    valores: string[];
};

export type ModeloGrade = {
    dominio_ml: string;
    // Atributo que define a variante da tabela (em roupa, GENDER) com os valores aceitos: é o que
    // separa uma tabela feminina de uma masculina, e o motivo de não dar para "reaproveitar" uma
    // tabela em outro gênero — cada gênero é uma tabela.
    atributo_template: { codigo_atributo_ml: string; nome_atributo: string; valores: string[] } | null;
    // Coluna do tamanho da etiqueta (main_attribute da grade).
    coluna_tamanho: ColunaGrade | null;
    colunas_medida: ColunaGrade[];
    // Colunas de lista obrigatórias na linha, como FILTRABLE_SIZE ("Equivalências"): a ficha as
    // marca read_only, mas a criação da tabela é recusada sem elas —
    // "Required attribute FILTRABLE_SIZE was not found in row SIZE 38". Verificado em 09/09/2026.
    colunas_lista: ColunaGrade[];
};

type AtributoFicha = {
    id: string;
    name: string;
    value_type?: string;
    tags?: string[];
    values?: { id?: string; name?: string }[];
    default_unit?: string;
};

// A ficha vem como árvore de grupos/componentes; o que interessa são os atributos das folhas, com
// o rótulo do componente que os agrupa (é ele que junta "…_FROM" e "…_TO" num campo só na tela).
const percorrerFicha = (no: unknown, rotulo = "", saida: { rotulo: string; attr: AtributoFicha }[] = []) => {
    if (Array.isArray(no)) {
        for (const item of no) percorrerFicha(item, rotulo, saida);
        return saida;
    }
    if (!no || typeof no !== "object") return saida;

    const obj = no as Record<string, unknown>;
    const rotuloAtual = typeof obj.label === "string" && obj.component ? obj.label : rotulo;

    if (Array.isArray(obj.attributes)) {
        for (const attr of obj.attributes as AtributoFicha[]) saida.push({ rotulo: rotuloAtual, attr });
    }
    for (const valor of Object.values(obj)) percorrerFicha(valor, rotuloAtual, saida);

    return saida;
};

const MEDIDAS = ["BODY_MEASURE", "CLOTHING_MEASURE"];

// Modelo do formulário de nova tabela: quais colunas existem no domínio da categoria do produto,
// quais são obrigatórias e que valores o atributo de template (gênero) aceita. Tudo lido da ficha
// do ML, nada chumbado — outro domínio (camisas, calçados) devolve outras colunas.
export const buscarModeloGrade = async (idsProdutos: number[], valorTemplate?: string): Promise<ModeloGrade> => {
    const { dominio, accessToken, template: atributoTemplate } = await contextoGradeProduto(idsProdutos);

    // A ficha do domínio só responde com o valor do template junto: mandar o corpo vazio devolve
    // 200 com {} — por isso os valores possíveis vêm dos atributos da categoria, e a ficha (com as
    // colunas de medida) é buscada já para um gênero. A de "Meninas" pode diferir da de "Homem".
    const valorEscolhido = valorTemplate || atributoTemplate?.valores[0];
    const ficha = atributoTemplate && valorEscolhido
        ? await buscarFichaGradeMercadoLivre(accessToken, dominio, [{ id: atributoTemplate.codigo_atributo_ml, value_name: valorEscolhido }])
        : {};

    const atributos = percorrerFicha(ficha);

    const tamanho = atributos.find(({ attr }) => attr.tags?.includes("main_attribute_candidate"));
    const colunaDe = ({ rotulo, attr }: { rotulo: string; attr: AtributoFicha }): ColunaGrade => ({
        codigo_atributo_ml: attr.id,
        nome_atributo: attr.name,
        rotulo: rotulo || attr.name,
        obrigatorio: !!attr.tags?.includes("required"),
        tipo_medida: attr.tags?.find((t) => MEDIDAS.includes(t)) ?? null,
        // Medida de roupa não declara default_unit na ficha, mas o ML grava e devolve tudo em cm
        // (verificado nas tabelas já existentes da conta).
        unidade: attr.default_unit ?? (attr.tags?.some((t) => MEDIDAS.includes(t)) ? "cm" : null),
        valores: (attr.values ?? []).map((v) => v.name ?? "").filter(Boolean),
    });

    return {
        dominio_ml: dominio,
        atributo_template: atributoTemplate,
        coluna_tamanho: tamanho ? colunaDe(tamanho) : null,
        // Só as medidas: o resto da ficha é filtro (marca, gênero) ou coluna que o ML preenche
        // sozinho (FILTRABLE_SIZE é read_only e derivado do tamanho).
        colunas_medida: atributos
            .filter(({ attr }) => attr.tags?.some((t) => MEDIDAS.includes(t)) && !attr.tags?.includes("read_only"))
            .map(colunaDe),
        colunas_lista: atributos
            .filter(
                ({ attr }) =>
                    attr.value_type === "list" &&
                    attr.tags?.includes("required") &&
                    !attr.tags?.includes("grid_filter") &&
                    attr.id !== tamanho?.attr.id,
            )
            .map(colunaDe),
    };
};

// Todas as tabelas que a conta tem no domínio, varridas por valor do template (gênero). O ML não
// tem "listar as tabelas do vendedor": POST /catalog/charts/search exige os filtros preenchidos, e
// filtro que falta é 400. Então a lista completa é uma busca por gênero.
export const listarGradesDaConta = async (idsProdutos: number[]): Promise<{
    dominio_ml: string;
    grades: (GradeAnuncio & { valor_template: string })[];
}> => {
    const { dominio, accessToken, filtros, template } = await contextoGradeProduto(idsProdutos);
    if (!template) return { dominio_ml: dominio, grades: [] };

    const usuario = (await buscarUsuarioMercadoLivre(accessToken)) as { id: number };
    const encontradas: (GradeAnuncio & { valor_template: string })[] = [];
    const vistas = new Set<string>();

    for (const valor of template.valores) {
        // Os outros filtros (marca) vão com o valor do produto; sem eles a busca é 400. Marca não
        // restringe o resultado na prática — a tabela não guarda marca —, mas é obrigatória.
        const filtrosDaBusca = filtros
            .filter((f) => f.codigo_atributo_ml !== template.codigo_atributo_ml)
            .map((f) => ({ id: f.codigo_atributo_ml, valor: f.valor || "Genérica" }));

        const grades = await buscarGradesMercadoLivre(accessToken, {
            dominio,
            sellerId: usuario.id,
            filtros: [...filtrosDaBusca, { id: template.codigo_atributo_ml, valor }],
        });

        for (const grade of grades) {
            const codigo = String(grade.id);
            if (vistas.has(codigo)) continue;
            vistas.add(codigo);
            encontradas.push({ ...normalizarGrade(grade), valor_template: valor });
        }
    }

    return { dominio_ml: dominio, grades: encontradas };
};

export type CriacaoGrade = {
    ids_produtos: number[];
    nome_grade: string;
    // Valor do atributo de template — o gênero da tabela.
    valor_template: string;
    linhas: { tamanho: string; medidas: Record<string, string> }[];
};

// Cria a tabela na conta do Mercado Livre. Uma tabela por gênero: a mesma grade não atende dois
// gêneros, e é por isso que a tela oferece copiar as linhas de uma existente em vez de "reusar".
export const criarGradeDaConta = async (dados: CriacaoGrade): Promise<GradeAnuncio> => {
    if (!dados.nome_grade?.trim()) throw { status: 400, message: "Dê um nome à tabela de medidas" };
    if (dados.linhas.length === 0) throw { status: 400, message: "A tabela precisa de ao menos um tamanho" };

    const { dominio, accessToken, siteId } = await contextoGradeProduto(dados.ids_produtos);
    const modelo = await buscarModeloGrade(dados.ids_produtos, dados.valor_template);

    if (!modelo.coluna_tamanho) {
        throw { status: 502, message: "O Mercado Livre não informou qual é a coluna de tamanho desta tabela de medidas." };
    }

    const obrigatorias = modelo.colunas_medida.filter((c) => c.obrigatorio);
    const tamanhosRepetidos = dados.linhas
        .map((l) => l.tamanho.trim().toLowerCase())
        .filter((t, i, todos) => todos.indexOf(t) !== i);
    if (tamanhosRepetidos.length > 0) {
        throw { status: 400, message: `Cada tamanho só pode aparecer uma vez na tabela: ${[...new Set(tamanhosRepetidos)].join(", ")}` };
    }

    const rows = dados.linhas.map((linha) => {
        const tamanho = linha.tamanho.trim();
        if (!tamanho) throw { status: 400, message: "Toda linha precisa do tamanho da etiqueta" };

        const faltando = obrigatorias.filter((c) => !(linha.medidas[c.codigo_atributo_ml] ?? "").trim());
        if (faltando.length > 0) {
            throw {
                status: 400,
                message: `Tamanho ${tamanho}: preencha ${faltando.map((c) => c.nome_atributo).join(", ")} — o Mercado Livre exige essa(s) medida(s) em toda linha.`,
            };
        }

        // Equivalência de tamanho: quando o valor digitado está na lista do ML, casa sozinho; se
        // não estiver, é preciso escolher — daí a mensagem com os valores aceitos.
        const listas = modelo.colunas_lista.map((coluna) => {
            const escolhido = (linha.medidas[coluna.codigo_atributo_ml] ?? "").trim();
            const valor = escolhido || coluna.valores.find((v) => v.toLowerCase() === tamanho.toLowerCase()) || "";
            if (!valor) {
                throw {
                    status: 400,
                    message:
                        `Tamanho ${tamanho}: escolha ${coluna.nome_atributo} — o Mercado Livre exige esse campo em toda linha e ` +
                        `"${tamanho}" não está na lista dele. Valores aceitos: ${coluna.valores.join(", ")}.`,
                };
            }
            if (!coluna.valores.some((v) => v.toLowerCase() === valor.toLowerCase())) {
                throw {
                    status: 400,
                    message: `Tamanho ${tamanho}: "${valor}" não é um valor aceito em ${coluna.nome_atributo}. Aceitos: ${coluna.valores.join(", ")}.`,
                };
            }
            return { id: coluna.codigo_atributo_ml, values: [{ name: valor }] };
        });

        return {
            attributes: [
                { id: modelo.coluna_tamanho!.codigo_atributo_ml, values: [{ name: tamanho }] },
                ...listas,
                // As medidas são number_unit: o ML espera "88 cm", não "88". A tela manda só o
                // número; a unidade vem da ficha (cm quando o ML não a declara, que é o caso das
                // medidas de roupa).
                ...modelo.colunas_medida
                    .filter((c) => (linha.medidas[c.codigo_atributo_ml] ?? "").trim())
                    .map((c) => ({
                        id: c.codigo_atributo_ml,
                        values: [{ name: formatarValorAtributoML(linha.medidas[c.codigo_atributo_ml] as string, c.unidade ?? "cm") }],
                    })),
            ],
        };
    });

    // MIXED_MEASURE porque a tela deixa preencher medidas do corpo e da peça na mesma tabela — é o
    // que as tabelas já existentes na conta usam.
    const payload: Record<string, unknown> = {
        names: { [siteId]: dados.nome_grade.trim() },
        domain_id: dominio.replace(new RegExp(`^${siteId}-`), ""),
        site_id: siteId,
        type: "SPECIFIC",
        measure_type: "MIXED_MEASURE",
        // Objeto, não array: mandar `[{...}]` (como aparece em exemplo da doc) responde 400
        // "Cannot deserialize value of type ChartMainAttribute from Array value".
        main_attribute: { site_id: siteId, id: modelo.coluna_tamanho.codigo_atributo_ml },
        attributes: modelo.atributo_template
            ? [{ id: modelo.atributo_template.codigo_atributo_ml, values: [{ name: dados.valor_template }] }]
            : [],
        rows,
    };

    return normalizarGrade(await criarGradeMercadoLivre(accessToken, payload));
};

// Exclui a tabela na conta do ML. A tabela usada por algum anúncio não some: o ML confere o
// vínculo por conta própria e devolve esse aviso, que é repassado inteiro para a tela.
export const excluirGradeDaConta = async (codigoGrade: string): Promise<string | null> => {
    if (!codigoGrade.trim()) throw { status: 400, message: "Informe a tabela a excluir" };

    const accessToken = await obterTokenAcessoMercadoLivre();
    const resposta = await excluirGradeMercadoLivre(accessToken, codigoGrade.trim());

    return resposta?.message ?? null;
};

// Resolve, para cada item que vai ao ar, a linha da grade que o payload precisa carregar. Devolve
// um mapa vazio quando a categoria não usa guia de tamanhos — aí nada é acrescentado ao payload.
//
// A linha pode vir escolhida da tela; quando não vem, é deduzida pelo tamanho (SIZE) do produto,
// que é o mesmo dado que o ML usa para montar a linha. Sem correspondência o erro sai aqui, com os
// tamanhos que a grade tem — melhor do que o "missing.fashion_grid.grid_row_id.values" do ML.
const resolverLinhasGradeAnuncio = async (
    accessToken: string,
    codigoCategoriaML: string,
    codigoGrade: string | null | undefined,
    itens: { id_produto: number; rotulo: string; atributos: { codigo_atributo_ml: string | null; valor: string }[]; codigo_linha_grade_ml?: string | null }[],
): Promise<Map<number, { codigo_grade_ml: string; codigo_linha_grade_ml: string }>> => {
    const { exigeGrade } = await analisarGradeCategoriaML(accessToken, codigoCategoriaML);
    if (!exigeGrade) return new Map();

    if (!codigoGrade) {
        throw {
            status: 400,
            message:
                "Esta categoria é de moda e o Mercado Livre só publica com uma tabela de medidas (guia de tamanhos). " +
                "Escolha a tabela na etapa de configuração do anúncio. Se a conta ainda não tiver nenhuma para este " +
                "tipo de peça, crie-a no Mercado Livre e tente de novo.",
        };
    }

    const grade = await buscarGradeMercadoLivrePorId(accessToken, codigoGrade);
    const linhas = (grade.rows ?? []).map(descreverLinhaGrade);
    if (linhas.length === 0) {
        throw { status: 400, message: `A tabela de medidas ${codigoGrade} não tem nenhuma linha de tamanho no Mercado Livre.` };
    }

    const tamanhosDisponiveis = linhas.map((l) => l.tamanho).filter(Boolean).join(", ");
    const resolvidas = new Map<number, { codigo_grade_ml: string; codigo_linha_grade_ml: string }>();

    // A grade carrega os valores dos filtros com que foi criada (Marca, Gênero). O ML recusa o item
    // cujo atributo diverge do da grade — 400 invalid.fashion_grid.attributes.values, "Attribute
    // [GENDER] is not valid", que não diz o que está errado. Verificado na conta em 09/09/2026.
    const filtrosDaGrade = (grade.attributes ?? [])
        .map((a) => ({ id: a.id, nome: a.name ?? a.id, valor: (a.values?.[0]?.name ?? "").trim() }))
        .filter((f) => f.valor);

    for (const item of itens) {
        for (const filtro of filtrosDaGrade) {
            const valorProduto = valorAtributoProduto(item.atributos, filtro.id);
            if (valorProduto && valorProduto.toLowerCase() !== filtro.valor.toLowerCase()) {
                throw {
                    status: 400,
                    message:
                        `${item.rotulo}: a tabela de medidas escolhida é de ${filtro.nome} "${filtro.valor}", mas o produto está como ` +
                        `"${valorProduto}". Escolha uma tabela do mesmo ${filtro.nome} ou corrija o produto — o Mercado Livre recusa a ` +
                        "publicação quando os dois não batem.",
                };
            }
        }
    }

    for (const item of itens) {
        const escolhida = (item.codigo_linha_grade_ml ?? "").trim();
        if (escolhida) {
            if (!linhas.some((l) => l.codigo_linha_grade_ml === escolhida)) {
                throw { status: 400, message: `${item.rotulo}: a linha ${escolhida} não pertence à tabela de medidas ${codigoGrade}.` };
            }
            resolvidas.set(item.id_produto, { codigo_grade_ml: String(grade.id), codigo_linha_grade_ml: escolhida });
            continue;
        }

        const tamanho = valorAtributoProduto(item.atributos, ATRIBUTO_TAMANHO_ML);
        const porTamanho = tamanho
            ? linhas.find((l) => (l.tamanho ?? "").toLowerCase() === tamanho.toLowerCase())
            : undefined;

        if (!porTamanho) {
            throw {
                status: 400,
                message: tamanho
                    ? `${item.rotulo}: a tabela de medidas escolhida não tem o tamanho "${tamanho}". Tamanhos da tabela: ${tamanhosDisponiveis}.`
                    : `${item.rotulo}: preencha o atributo Tamanho para o Mercado Livre saber qual linha da tabela de medidas usar.`,
            };
        }

        resolvidas.set(item.id_produto, { codigo_grade_ml: String(grade.id), codigo_linha_grade_ml: porTamanho.codigo_linha_grade_ml });
    }

    return resolvidas;
};

// Os dois atributos que o payload carrega quando a categoria usa guia de tamanhos.
const atributosGradeML = (
    grade: { codigo_grade_ml: string; codigo_linha_grade_ml: string } | undefined,
): { id: string; value_name: string }[] =>
    grade
        ? [
              { id: ATRIBUTO_GRADE_ML, value_name: grade.codigo_grade_ml },
              { id: ATRIBUTO_LINHA_GRADE_ML, value_name: grade.codigo_linha_grade_ml },
          ]
        : [];

// Cria um anúncio a partir de um produto individual: valida estoque/SKU/atributos, publica no ML
// (item único) e persiste localmente.
export const criarAnuncioProduto = async (dados: CriacaoAnuncioProduto, opcoes?: OpcoesCriacaoAnuncio): Promise<ResultadoCriacaoAnuncio> => {
    const produto = await buscarProdutoParaAnuncio(dados.id_produto);
    if (!produto) throw { status: 404, message: "Produto não encontrado" };

    const disponivel = await estoqueDisponivelProduto(produto.id_produto, produto.quantidade_produto);
    if (dados.quantidade_anuncio_item > disponivel) {
        throw { status: 400, message: `Quantidade anunciada (${dados.quantidade_anuncio_item}) maior que o estoque disponível (${disponivel})` };
    }

    await verificarSkuDisponivel(produto.id_produto, produto.nome_produto);

    const { categoria, atributos: atributosCategoria } = await buscarCategoriaParaAnuncio(produto.id_categoria);
    const atributosProduto = await buscarAtributosProdutoML(produto.id_produto);
    validarAtributosObrigatorios(atributosCategoria, atributosProduto, produto.nome_produto);

    const accessToken = await obterTokenAcessoMercadoLivre();

    // Guia de tamanhos: em categoria de moda o ML exige SIZE_GRID_ID/SIZE_GRID_ROW_ID no payload.
    // Fora dela o mapa volta vazio e nada muda.
    const gradesPorProduto = await resolverLinhasGradeAnuncio(
        accessToken,
        categoria.codigo_categoria_ml as string,
        dados.codigo_grade_ml,
        [{
            id_produto: produto.id_produto,
            rotulo: produto.nome_produto,
            atributos: atributosProduto,
            codigo_linha_grade_ml: dados.codigo_linha_grade_ml,
        }],
    );
    const gradeDoProduto = gradesPorProduto.get(produto.id_produto);

    const payload: Record<string, unknown> = {
        // Modelo User Products (ver documentação/referencias-api-mercado-livre): quem escreve o
        // título é o ML, compondo family_name + os atributos de variação do item — verificado na
        // conta em 28/08/2026, onde family_name "Calça Jeans Skinny Ri19..." vira o título
        // "Calça Jeans Skinny Ri19... Azul Jeans 40". Por isso NÃO se manda "title": mandar o
        // título já completo faria o ML repetir cor e tamanho no fim ("... Azul 40 Azul Jeans 40").
        // O campo da tela pede justamente o nome genérico, sem variação.
        family_name: dados.titulo_anuncio,
        category_id: categoria.codigo_categoria_ml,
        price: dados.valor_venda_anuncio_item,
        currency_id: "BRL",
        available_quantity: dados.quantidade_anuncio_item,
        buying_mode: "buy_it_now",
        condition: "new",
        listing_type_id: TIPO_ANUNCIO_PARA_LISTING_TYPE[dados.tipo_anuncio],
        attributes: [
            ...mapearAtributosML(atributosProduto),
            ...atributosEmbalagemML(produto),
            ...atributosGradeML(gradeDoProduto),
            { id: "SELLER_SKU", value_name: produto.sku_produto },
        ],
    };

    if (dados.imagens.length > 0) {
        payload.pictures = [...dados.imagens]
            .sort((a, b) => a.ordem_exibicao_imagem - b.ordem_exibicao_imagem)
            .map((img) => ({ source: img.url_imagem }));
    }

    // Validação antes de publicar, sempre — não só em homologação. O POST /items/validate cobra as
    // mesmas exigências do POST /items (atributo fora da lista, grade de tamanhos ausente, medidas da
    // embalagem faltando) sem criar nada, então é ele que transforma um anúncio recusado pela metade
    // num erro de tela antes de qualquer coisa subir ao ar.
    const avisos = await validarAnuncioMercadoLivre(accessToken, payload);

    if (opcoes?.somenteValidar) return { validacao: true, avisos: avisosParaTela(avisos) };

    if (await obterModoHomologacaoML()) {
        return {
            homologacao: true,
            mensagem: `"${dados.titulo_anuncio}" passaria na validação do Mercado Livre. Nada foi publicado.${sufixoAvisosValidacao(avisos)}`,
        };
    }

    const criado = (await criarAnuncioMercadoLivre(accessToken, payload)) as { id: string; permalink: string; title?: string };

    // O título exibido é o que o ML compôs, não o que foi digitado — guardar o digitado deixaria a
    // tela mostrando um título que não é o do anúncio, e a primeira sincronização o sobrescreveria.
    const tituloPublicado = criado.title || dados.titulo_anuncio;

    if (dados.descricao_anuncio) {
        await atualizarDescricaoMercadoLivre(accessToken, criado.id, dados.descricao_anuncio);
    }

    const resultado = (await db.query(
        `insert into anuncio (
            tipo_origem_anuncio, id_familia, id_produto, codigo_anuncio,
            titulo_anuncio, tipo_anuncio, status_anuncio, permalink_anuncio, descricao_anuncio
        ) values ('produto', null, ?, ?, ?, ?, 'ativo', ?, ?)`,
        [produto.id_produto, criado.id, tituloPublicado, dados.tipo_anuncio, criado.permalink, dados.descricao_anuncio ?? null],
    )) as { insertId: number };
    const idAnuncio = resultado.insertId;

    const resultadoItem = (await db.query(
        `insert into anuncio_item (
            id_anuncio, id_produto, codigo_anuncio_item, nome_anuncio_item,
            valor_venda_anuncio_item, quantidade_anuncio_item, status_anuncio_item, atributos_anuncio_item,
            permalink_anuncio_item, codigo_grade_ml, codigo_linha_grade_ml
        ) values (?, ?, ?, null, ?, ?, 'ativo', null, ?, ?, ?)`,
        [idAnuncio, produto.id_produto, `${criado.id}-UNICO`, dados.valor_venda_anuncio_item, dados.quantidade_anuncio_item, criado.permalink,
         gradeDoProduto?.codigo_grade_ml ?? null, gradeDoProduto?.codigo_linha_grade_ml ?? null],
    )) as { insertId: number };

    for (let i = 0; i < dados.imagens.length; i++) {
        await db.query(
            `insert into imagem (id_anuncio_item, url_imagem, ordem_exibicao_imagem) values (?, ?, ?)`,
            [resultadoItem.insertId, dados.imagens[i].url_imagem, i],
        );
    }

    // A modelagem de um produto avulso é ele mesmo; se ele pertence a uma família, a família é que
    // descreve a modelagem e é nela que a escolha fica registrada.
    await registrarGradePreferida(
        accessToken,
        categoria.codigo_categoria_ml as string,
        produto.id_familia ? { tipo: "familia", id: produto.id_familia } : { tipo: "produto", id: produto.id_produto },
        gradeDoProduto?.codigo_grade_ml,
    );

    return { ...await buscarAnuncioDetalhe(idAnuncio), avisos: avisosParaTela(avisos) };
};

// Encerra no ML anúncios recém-criados. Usado quando a publicação de uma família falha no meio:
// os membros já publicados ficariam à venda sem nenhum registro local que os controle.
const encerrarAnunciosPublicados = async (accessToken: string, codigos: string[]): Promise<string[]> => {
    const naoEncerrados: string[] = [];
    for (const codigo of codigos) {
        try {
            await atualizarAnuncioMercadoLivre(accessToken, codigo, { status: "closed" });
        } catch {
            naoEncerrados.push(codigo);
        }
    }
    return naoEncerrados;
};

// Cria um anúncio a partir de uma família. No modelo User Products cada variação é um anúncio
// próprio no ML (um MLB por membro), ligado aos irmãos pelo family_id que o ML atribui a partir do
// family_name — o array "variations" do formato antigo não é aceito nessas contas. Então aqui se
// publica um POST /items por membro, com o mesmo family_name, e localmente o grupo é guardado no
// mesmo formato que a sincronização já usa: anúncio-pai "FAM-{family_id}" com um anuncio_item por
// MLB. Assim criação e importação convergem, e editar/pausar/sincronizar família (que já iteram os
// MLBs dos itens) funcionam igual para anúncio criado aqui e para anúncio importado.
export const criarAnuncioFamilia = async (dados: CriacaoAnuncioFamilia, opcoes?: OpcoesCriacaoAnuncio): Promise<ResultadoCriacaoAnuncio> => {
    if (dados.itens.length === 0) throw { status: 400, message: "Informe ao menos um produto da família" };

    const membros = await Promise.all(
        dados.itens.map(async (item) => {
            const produto = await buscarProdutoParaAnuncio(item.id_produto);
            if (!produto) throw { status: 404, message: `Produto ${item.id_produto} não encontrado` };
            const atributos = await buscarAtributosProdutoML(produto.id_produto);
            return { item, produto, atributos };
        }),
    );

    const idCategoria = membros[0].produto.id_categoria;
    if (membros.some((m) => m.produto.id_categoria !== idCategoria)) {
        throw { status: 400, message: "Todos os produtos da família devem ter a mesma categoria para anunciar juntos" };
    }

    const { categoria, atributos: atributosCategoria } = await buscarCategoriaParaAnuncio(idCategoria);

    validarVariacoesFamilia(atributosCategoria, membros);

    for (const m of membros) {
        validarAtributosObrigatorios(atributosCategoria, m.atributos, m.produto.nome_produto);
        const disponivel = await estoqueDisponivelProduto(m.produto.id_produto, m.produto.quantidade_produto);
        if (m.item.quantidade_anuncio_item > disponivel) {
            throw { status: 400, message: `${m.produto.nome_produto}: quantidade anunciada (${m.item.quantidade_anuncio_item}) maior que o estoque disponível (${disponivel})` };
        }
        await verificarSkuDisponivel(m.produto.id_produto, m.produto.nome_produto);
    }

    // Atributos de variação continuam importando localmente: são eles que nomeiam a variação na
    // tela (atributos_anuncio_item). No payload do ML vão junto dos demais, no "attributes" do
    // próprio membro — é o que diferencia um irmão do outro dentro da família.
    const idsAtributosVariante = new Set(
        atributosCategoria.filter((a) => a.variante_categoria_atributo).map((a) => a.id_atributo),
    );

    const familias = (await db.query(
        `select nome_familia from familia where id_familia = ?`,
        [dados.id_familia],
    )) as { nome_familia: string }[];
    // O nome da família é exatamente o nome genérico que o ML espera em family_name — ver
    // criarAnuncioProduto para por que o título completo não serve.
    const nomeFamilia = familias[0]?.nome_familia ?? dados.titulo_anuncio;

    const accessToken = await obterTokenAcessoMercadoLivre();

    // Uma grade só para a família inteira (é o User Product que aponta para a tabela), com uma
    // linha por membro: cada variação tem o seu tamanho.
    const gradesPorProduto = await resolverLinhasGradeAnuncio(
        accessToken,
        categoria.codigo_categoria_ml as string,
        dados.codigo_grade_ml,
        membros.map((m) => ({
            id_produto: m.produto.id_produto,
            rotulo: m.produto.nome_produto,
            atributos: m.atributos,
            codigo_linha_grade_ml: m.item.codigo_linha_grade_ml,
        })),
    );

    const ordenar = (imagens: { url_imagem: string; ordem_exibicao_imagem: number }[]) =>
        [...imagens].sort((a, b) => a.ordem_exibicao_imagem - b.ordem_exibicao_imagem);

    const imagensComuns = ordenar(dados.imagens);

    // Cada variação é um anúncio próprio no ML e tem a própria galeria: mandar as mesmas fotos para
    // todos os irmãos fazia o comprador escolher "Azul" e ver a foto da vermelha. Quem não enviou
    // foto específica continua herdando as comuns — é o caso de variação por tamanho, em que a peça
    // é a mesma.
    const imagensDoMembro = (m: typeof membros[number]) =>
        m.item.imagens && m.item.imagens.length > 0 ? ordenar(m.item.imagens) : imagensComuns;

    const montarPayloadMembro = (m: typeof membros[number]): Record<string, unknown> => {
        const payload: Record<string, unknown> = {
            family_name: nomeFamilia,
            category_id: categoria.codigo_categoria_ml,
            price: m.item.valor_venda_anuncio_item,
            currency_id: "BRL",
            available_quantity: m.item.quantidade_anuncio_item,
            buying_mode: "buy_it_now",
            condition: "new",
            listing_type_id: TIPO_ANUNCIO_PARA_LISTING_TYPE[dados.tipo_anuncio],
            attributes: [
                ...mapearAtributosML(m.atributos),
                ...atributosEmbalagemML(m.produto),
                ...atributosGradeML(gradesPorProduto.get(m.produto.id_produto)),
                { id: "SELLER_SKU", value_name: m.produto.sku_produto },
            ],
        };
        const imagens = imagensDoMembro(m);
        if (imagens.length > 0) {
            payload.pictures = imagens.map((img) => ({ source: img.url_imagem }));
        }
        return payload;
    };

    // Valida TODOS os membros antes de publicar qualquer um. A família é publicada membro a membro:
    // sem isso, o quinto recusado pelo ML deixa quatro anúncios no ar para serem encerrados na volta
    // (encerrarAnunciosPublicados), com a janela em que ficaram à venda e o risco de algum não
    // encerrar. Validando antes, o erro aparece com nada publicado.
    const avisos: AvisoMercadoLivre[] = [];
    for (const m of membros) {
        avisos.push(...await validarAnuncioMercadoLivre(accessToken, montarPayloadMembro(m)));
    }

    if (opcoes?.somenteValidar) return { validacao: true, avisos: avisosParaTela(avisos) };

    if (await obterModoHomologacaoML()) {
        return {
            homologacao: true,
            mensagem: `"${nomeFamilia}" passaria na validação do Mercado Livre, com ${dados.itens.length} anúncios (um por variação). Nada foi publicado.${sufixoAvisosValidacao(avisos)}`,
        };
    }

    type MembroPublicado = { membro: typeof membros[number]; id: string; permalink: string; familyId: string | null };
    const publicados: MembroPublicado[] = [];

    try {
        for (const m of membros) {
            const criado = (await criarAnuncioMercadoLivre(accessToken, montarPayloadMembro(m))) as {
                id: string;
                permalink: string;
                family_id?: number | string | null;
            };
            publicados.push({
                membro: m,
                id: criado.id,
                permalink: criado.permalink,
                familyId: criado.family_id != null ? String(criado.family_id) : null,
            });

            if (dados.descricao_anuncio) {
                await atualizarDescricaoMercadoLivre(accessToken, criado.id, dados.descricao_anuncio);
            }
        }
    } catch (erro) {
        // Publicação parcial: o que já subiu fica à venda sem controle nenhum aqui. Encerra antes de
        // propagar o erro, e se algum não puder ser encerrado diz qual, para o usuário resolver no ML.
        const original = (erro as ErroController)?.message ?? "Falha ao publicar a família no Mercado Livre";
        const naoEncerrados = await encerrarAnunciosPublicados(accessToken, publicados.map((p) => p.id));
        const sufixo = naoEncerrados.length > 0
            ? ` Atenção: não foi possível encerrar ${naoEncerrados.join(", ")} — encerre manualmente no Mercado Livre.`
            : publicados.length > 0
                ? ` Os ${publicados.length} anúncios já publicados foram encerrados; nada ficou no ar.`
                : "";
        throw { status: (erro as ErroController)?.status ?? 502, message: `${original}${sufixo}` };
    }

    // family_id é atribuído pelo ML e é o que agrupa os irmãos. Se o POST não o devolveu, relê os
    // itens criados para pegá-lo — sem ele o grupo local não casaria com o que a sincronização monta.
    let familyId = publicados.find((p) => p.familyId)?.familyId ?? null;
    if (!familyId) {
        const relidos = await buscarAnunciosEmLoteMercadoLivre(accessToken, publicados.map((p) => p.id));
        familyId = relidos.find((a) => a.family_id != null)?.family_id?.toString() ?? null;
    }

    const codigoAnuncio = `${PREFIXO_FAMILIA}${familyId ?? publicados[0].id}`;

    const resultado = (await db.query(
        `insert into anuncio (
            tipo_origem_anuncio, id_familia, id_produto, codigo_anuncio,
            titulo_anuncio, tipo_anuncio, status_anuncio, permalink_anuncio, descricao_anuncio
        ) values ('familia', ?, null, ?, ?, ?, 'ativo', ?, ?)`,
        [dados.id_familia, codigoAnuncio, nomeFamilia, dados.tipo_anuncio, publicados[0].permalink, dados.descricao_anuncio ?? null],
    )) as { insertId: number };
    const idAnuncio = resultado.insertId;

    for (const p of publicados) {
        const atributosVariante: Record<string, string> = {};
        for (const a of p.membro.atributos) {
            if (idsAtributosVariante.has(a.id_atributo)) atributosVariante[a.nome_atributo] = a.valor;
        }

        const gradeDoMembro = gradesPorProduto.get(p.membro.produto.id_produto);

        const resultadoItem = (await db.query(
            `insert into anuncio_item (
                id_anuncio, id_produto, codigo_anuncio_item, nome_anuncio_item,
                valor_venda_anuncio_item, quantidade_anuncio_item, status_anuncio_item, atributos_anuncio_item,
                permalink_anuncio_item, codigo_grade_ml, codigo_linha_grade_ml
            ) values (?, ?, ?, ?, ?, ?, 'ativo', ?, ?, ?, ?)`,
            [
                idAnuncio,
                p.membro.produto.id_produto,
                p.id,
                p.membro.produto.nome_produto,
                p.membro.item.valor_venda_anuncio_item,
                p.membro.item.quantidade_anuncio_item,
                Object.keys(atributosVariante).length > 0 ? JSON.stringify(atributosVariante) : null,
                p.permalink,
                gradeDoMembro?.codigo_grade_ml ?? null,
                gradeDoMembro?.codigo_linha_grade_ml ?? null,
            ],
        )) as { insertId: number };

        const imagensMembro = imagensDoMembro(p.membro);
        for (let j = 0; j < imagensMembro.length; j++) {
            await db.query(
                `insert into imagem (id_anuncio_item, url_imagem, ordem_exibicao_imagem) values (?, ?, ?)`,
                [resultadoItem.insertId, imagensMembro[j].url_imagem, j],
            );
        }
    }

    // A tabela é uma só para o anúncio inteiro (o que muda entre os membros é a linha), então basta
    // a do primeiro membro para registrar a escolha da família.
    await registrarGradePreferida(
        accessToken,
        categoria.codigo_categoria_ml as string,
        { tipo: "familia", id: dados.id_familia },
        gradesPorProduto.get(membros[0].produto.id_produto)?.codigo_grade_ml,
    );

    return { ...await buscarAnuncioDetalhe(idAnuncio), avisos: avisosParaTela(avisos) };
};

// Edita um anúncio: monta o payload do ML, faz o PUT, atualiza descrição (endpoint separado)
// e só então persiste as mudanças no banco local para manter consistência com o ML.
// Explicação em português do único aviso do ML que tem consequência para os dados locais. O texto
// original do ML vem junto na lista, então o usuário vê os dois.
const MENSAGEM_PRECO_IGNORADO =
    "O Mercado Livre não aplicou o novo preço porque este anúncio tem automação de preços ativa. " +
    "O preço no sistema foi mantido igual ao do Mercado Livre para os dois não divergirem.";

// Traduz os avisos crus em mensagens para a tela. Quando há aviso de preço, a explicação nossa vem
// primeiro, porque é ela que diz o que aconteceu com o dado local.
const formatarAvisos = (avisos: AvisoMercadoLivre[]): string[] => {
    const doML = avisos.map((a) => `Mercado Livre: ${a.mensagem}`);
    return avisos.some(isAvisoDePrecoNaoAplicado) ? [MENSAGEM_PRECO_IGNORADO, ...doML] : doML;
};

// Mudar o family_name pode fazer o ML recalcular o family_id do grupo. O anúncio-pai local é
// identificado por "FAM-{family_id}", então um family_id novo deixaria esse registro apontando para
// uma família que não existe mais — e a próxima sincronização criaria um segundo anúncio para os
// mesmos MLBs. Relê um membro depois da edição e realinha o código local quando isso acontece.
const reconciliarFamilyId = async (accessToken: string, idAnuncio: number, detalhe: AnuncioComItens) => {
    const codigos = detalhe.itens
        .filter((i) => isCodigoMLB(i.codigo_anuncio_item))
        .map((i) => i.codigo_anuncio_item);
    if (codigos.length === 0) return;

    const membros = await buscarAnunciosEmLoteMercadoLivre(accessToken, codigos.slice(0, 1));
    const familyId = membros[0]?.family_id;
    if (familyId == null) return;

    const codigoAtual = `${PREFIXO_FAMILIA}${familyId}`;
    if (codigoAtual === detalhe.codigo_anuncio) return;

    await db.query(`update anuncio set codigo_anuncio = ? where id_anuncio = ?`, [codigoAtual, idAnuncio]);
};

// Extrai o id da foto a partir da URL do mlstatic. O id NÃO é só o "686561-MLB112283825903" que
// salta aos olhos: ele inclui o sufixo de data que vem depois — o id real é
// "686561-MLB112283825903_052026". Um regex que parasse nos dígitos devolvia um id que o ML não
// reconhece, e o PUT voltava com "Invalid pictures.id" / "Picture id ... does not exist"
// (verificado contra GET /items/MLB4713394939 em 22/09/2026).
//
// A URL tem a forma https://http2.mlstatic.com/D_<prefixo?><id>-<tamanho>.<ext>, onde o prefixo
// (NQ_NP_, NQ_NP_2X_) só aparece em miniatura e o tamanho é uma letra (O de original, I, V...).
// Devolve null para o que não for foto hospedada no ML — upload novo do próprio sistema, que vai
// como "source".
const extrairIdPictureML = (url: string): string | null => {
    const arquivo = url.split("?")[0].split("/").pop() ?? "";
    const semExtensao = arquivo.replace(/\.[a-z0-9]+$/i, "");
    const corpo = semExtensao.replace(/^D_(?:NQ_)?(?:NP_)?(?:2X_)?/, "");
    const semSufixo = corpo.replace(/-[A-Z]$/, "");
    return /^\d+-ML[A-Z]\d+(?:_\d+)?$/.test(semSufixo) ? semSufixo : null;
};

// Monta o array "pictures" do payload do ML a partir da galeria editada de UM item. Fotos já
// hospedadas no ML precisam ser referenciadas pelo id — reenviar uma existente como "source" faz o
// ML recusar com "Cannot update item". Só upload novo (URL local do próprio sistema) vai como
// source. O ML substitui o array inteiro; a primeira é a capa.
const montarPicturesML = (imagens: EdicaoImagem[]): ({ id: string } | { source: string })[] =>
    [...imagens]
        .sort((a, b) => a.ordem_exibicao_imagem - b.ordem_exibicao_imagem)
        .map((img) => {
            const idML = extrairIdPictureML(img.url_imagem);
            return idML ? { id: idML } : { source: img.url_imagem };
        });

// A tela manda a galeria em toda edição, mesmo quando o usuário só mexeu no estoque. Reenviar
// "pictures" sem necessidade é arriscado: o ML substitui o array inteiro, então uma foto trocada
// lá e ainda não sincronizada aqui seria sobrescrita pela cópia local antiga — e ainda expõe a
// edição a recusas de id que nada têm a ver com o que se quis mudar. Só vai ao ML a galeria que
// mudou de verdade (mesma ordem, mesmas URLs = não mudou).
const galeriaMudou = (recebidas: EdicaoImagem[] | undefined, atuais: { url_imagem: string; ordem_exibicao_imagem: number }[]): boolean => {
    if (recebidas === undefined) return false;

    const ordenar = (lista: { url_imagem: string; ordem_exibicao_imagem: number }[]) =>
        [...lista].sort((a, b) => a.ordem_exibicao_imagem - b.ordem_exibicao_imagem).map((i) => i.url_imagem);

    const novas = ordenar(recebidas);
    const antigas = ordenar(atuais);

    return novas.length !== antigas.length || novas.some((url, i) => url !== antigas[i]);
};

export const editarAnuncio = async (idAnuncio: number, dados: EdicaoAnuncio): Promise<ResultadoEdicaoAnuncio> => {
    const detalhe = await buscarAnuncioDetalhe(idAnuncio);

    // Avisos acumulados de todos os PUTs feitos nesta edição (família manda um por membro).
    const avisos: AvisoMercadoLivre[] = [];

    // O que decide se há push ao ML é o anúncio ter um MLB, não a origem: anúncios criados aqui
    // (tipo_origem 'produto'/'familia') também são publicados no ML e guardam o MLB em
    // codigo_anuncio. Filtrar por "importado" deixava a edição desses só no banco local.
    const codigoML = detalhe.codigo_anuncio;
    const publicadoNoML = isCodigoMLB(codigoML);

    // Mapeia itens recebidos por id para casar com os itens persistidos.
    const itensRecebidos = new Map((dados.itens ?? []).map((i) => [i.id_anuncio_item, i]));

    // Anúncio-pai de família: cada item é um MLB separado. Não existe um único MLB a editar — então
    // preço/quantidade/status vão por PUT individual em cada membro. Descrição e galeria são por
    // anúncio no ML (cada um com sua foto), então continuam só no banco local.
    if (isAnuncioFamilia(detalhe.codigo_anuncio)) {
        const accessToken = await obterTokenAcessoMercadoLivre();
        const novoStatusML =
            dados.status_anuncio !== undefined && dados.status_anuncio !== "rascunho" && dados.status_anuncio !== detalhe.status_anuncio
                ? STATUS_LOCAL_PARA_ML[dados.status_anuncio]
                : undefined;

        // O nome é da família inteira, não de um membro: basta um PUT de family_name em qualquer
        // MLB do grupo, e o ML replica para os irmãos do mesmo User Product (de forma assíncrona).
        // Mandar em todos duplicaria o mesmo trabalho e ainda correria o risco de recálculos
        // concorrentes do family_id.
        const novoNome =
            dados.titulo_anuncio !== undefined && dados.titulo_anuncio !== detalhe.titulo_anuncio
                ? dados.titulo_anuncio
                : undefined;
        let nomeEnviado = false;
        // Cada PUT é isolado: se um membro recusar (ex.: ativar com estoque zero), os outros que já
        // deram certo continuam sendo gravados — mesma lógica de alterarStatusAnuncio, pra não deixar
        // o banco divergindo do ML quando a família tem vários itens editados de uma vez.
        const itensAplicados: EdicaoAnuncioItem[] = [];
        const falhas: string[] = [];

        for (const item of detalhe.itens) {
            if (!isCodigoMLB(item.codigo_anuncio_item)) continue;
            const recebido = itensRecebidos.get(item.id_anuncio_item);
            const payloadItem: Record<string, unknown> = {};
            if (recebido) {
                payloadItem.price = Number(recebido.valor_venda_anuncio_item);
                payloadItem.available_quantity = Number(recebido.quantidade_anuncio_item);
            }
            // Status por item tem prioridade: cada membro da família pode ficar num status
            // diferente no ML (ex.: pausar só a cor que não vende). Sem override por item, cai no
            // status geral enviado pra tela toda (compatibilidade com o toggle em massa antigo).
            if (recebido?.status_anuncio_item && recebido.status_anuncio_item !== item.status_anuncio_item) {
                payloadItem.status = STATUS_LOCAL_PARA_ML[recebido.status_anuncio_item];
            } else if (novoStatusML) {
                payloadItem.status = novoStatusML;
            }
            // Galeria própria do membro: cada MLB da família tem seu próprio array de pictures no
            // ML, então a edição de imagem vai junto do PUT desse item específico, nunca dos outros.
            if (galeriaMudou(recebido?.imagens, item.imagens)) {
                payloadItem.pictures = montarPicturesML(recebido!.imagens!);
            }
            const enviaNomeNesteItem = novoNome !== undefined && !nomeEnviado;
            if (enviaNomeNesteItem) payloadItem.family_name = novoNome;

            if (Object.keys(payloadItem).length === 0) continue;

            try {
                const resposta = await atualizarAnuncioMercadoLivre(accessToken, item.codigo_anuncio_item, payloadItem);
                avisos.push(...extrairAvisosMercadoLivre(resposta));
                if (enviaNomeNesteItem) nomeEnviado = true;
                if (recebido) itensAplicados.push(recebido);
            } catch (erro) {
                const motivo = (erro as ErroController)?.message ?? "erro desconhecido";
                falhas.push(`${item.codigo_anuncio_item}: ${motivo}`);
            }
        }

        if (nomeEnviado) await reconciliarFamilyId(accessToken, idAnuncio, detalhe);

        const anuncioFamilia = await persistirEdicaoLocal(
            idAnuncio,
            { ...dados, itens: itensAplicados },
            avisos.some(isAvisoDePrecoNaoAplicado),
        );

        if (falhas.length > 0) {
            throw {
                status: 502,
                message: `Alguns itens da família não foram atualizados no Mercado Livre: ${falhas.join("; ")}`,
                details: formatarAvisos(avisos),
            };
        }

        return { anuncio: anuncioFamilia, avisos: formatarAvisos(avisos) };
    }

    const payload: Record<string, unknown> = {};

    // No modelo User Products quem se edita é o family_name, não o title: o title é derivado
    // (family_name + atributos de variação) e é justamente ele que o ML congela depois da primeira
    // venda. Editar family_name é permitido mesmo com venda — o ML recalcula o title e propaga a
    // mudança para todos os itens do mesmo User Product. Ver seção 10 da referência do ML.
    if (dados.titulo_anuncio !== undefined && dados.titulo_anuncio !== detalhe.titulo_anuncio) {
        payload.family_name = dados.titulo_anuncio;
    }

    if (dados.status_anuncio !== undefined && dados.status_anuncio !== "rascunho" && dados.status_anuncio !== detalhe.status_anuncio) {
        payload.status = STATUS_LOCAL_PARA_ML[dados.status_anuncio];
    }

    const temVariacoes = detalhe.itens.some((i) => extrairIdVariacaoML(i.codigo_anuncio_item) !== null);

    // Galeria pra persistir localmente depois do PUT: por padrão é a que veio da tela, item por
    // item. Só muda no caso de variação nativa, tratado abaixo.
    let itensParaPersistir = dados.itens;

    if (temVariacoes) {
        // ML exige enviar TODAS as variações; ausências são apagadas. Usa valor recebido ou o atual.
        payload.variations = detalhe.itens
            .map((item) => {
                const idVar = extrairIdVariacaoML(item.codigo_anuncio_item);
                if (idVar === null) return null;
                const recebido = itensRecebidos.get(item.id_anuncio_item);
                return {
                    id: idVar,
                    price: Number(recebido?.valor_venda_anuncio_item ?? item.valor_venda_anuncio_item),
                    available_quantity: Number(recebido?.quantidade_anuncio_item ?? item.quantidade_anuncio_item),
                };
            })
            .filter((v) => v !== null);

        // Variação NATIVA do ML é um único MLB com sub-variações: as fotos são do anúncio como um
        // todo, não por variação (ver persistirAnuncioComVariacoes). Pega a galeria que qualquer
        // item mandou (a tela envia a mesma pra todos nesse caso) e aplica no nível raiz; depois
        // replica pra todos os itens locais, porque fisicamente é a mesma galeria no ML.
        const galeriaCompartilhada = detalhe.itens
            .map((item) => itensRecebidos.get(item.id_anuncio_item)?.imagens)
            .find((imgs) => imgs !== undefined);
        if (galeriaCompartilhada !== undefined) {
            // A comparação é contra a galeria do primeiro item: em variação nativa todos os itens
            // locais espelham a mesma galeria do MLB.
            if (galeriaMudou(galeriaCompartilhada, detalhe.itens[0]?.imagens ?? [])) {
                payload.pictures = montarPicturesML(galeriaCompartilhada);
            }
            itensParaPersistir = (dados.itens ?? []).map((i) => ({ ...i, imagens: galeriaCompartilhada }));
        }
    } else if (detalhe.itens.length > 0) {
        // Item único: preço, quantidade e galeria vão no nível raiz do anúncio (só existe um MLB).
        const item = detalhe.itens[0];
        const recebido = itensRecebidos.get(item.id_anuncio_item);
        payload.price = Number(recebido?.valor_venda_anuncio_item ?? item.valor_venda_anuncio_item);
        payload.available_quantity = Number(recebido?.quantidade_anuncio_item ?? item.quantidade_anuncio_item);
        if (galeriaMudou(recebido?.imagens, item.imagens)) {
            payload.pictures = montarPicturesML(recebido!.imagens!);
        }
    }

    // O que se grava como título local é o title que o ML devolve depois do PUT, não o nome
    // digitado: o ML recompõe o title juntando o family_name aos atributos de variação, então
    // gravar o digitado deixaria a tela mostrando um título diferente do que está no anúncio.
    let dadosPersistir: EdicaoAnuncio = { ...dados, itens: itensParaPersistir };

    if (publicadoNoML) {
        const accessToken = await obterTokenAcessoMercadoLivre();

        if (Object.keys(payload).length > 0) {
            const resposta = await atualizarAnuncioMercadoLivre(accessToken, codigoML, payload);
            avisos.push(...extrairAvisosMercadoLivre(resposta));

            const tituloML = (resposta as { title?: unknown } | null)?.title;
            if (payload.family_name !== undefined && typeof tituloML === "string" && tituloML.trim()) {
                dadosPersistir = { ...dadosPersistir, titulo_anuncio: tituloML };
            }
        }

        if (dados.descricao_anuncio !== undefined && dados.descricao_anuncio !== detalhe.descricao_anuncio) {
            await atualizarDescricaoMercadoLivre(accessToken, codigoML, dados.descricao_anuncio ?? "");
        }
    }

    const anuncio = await persistirEdicaoLocal(idAnuncio, dadosPersistir, avisos.some(isAvisoDePrecoNaoAplicado));
    return { anuncio, avisos: formatarAvisos(avisos) };
};

// Persiste no banco as mudanças do anúncio e de seus itens (após sucesso no ML).
// ignorarPreco: o ML respondeu 200 mas avisou que não aplicou o preço (automação de preços ativa).
// Nesse caso o preço local NÃO é regravado — gravar o valor recusado faria o banco divergir do ML.
const persistirEdicaoLocal = async (
    idAnuncio: number,
    dados: EdicaoAnuncio,
    ignorarPreco = false,
): Promise<AnuncioComItens> => {
    const campos: string[] = [];
    const valores: unknown[] = [];

    if (dados.titulo_anuncio !== undefined) { campos.push("titulo_anuncio = ?"); valores.push(dados.titulo_anuncio); }
    if (dados.descricao_anuncio !== undefined) { campos.push("descricao_anuncio = ?"); valores.push(dados.descricao_anuncio || null); }
    if (dados.status_anuncio !== undefined) { campos.push("status_anuncio = ?"); valores.push(dados.status_anuncio); }

    if (campos.length > 0) {
        valores.push(idAnuncio);
        await db.query(`update anuncio set ${campos.join(", ")} where id_anuncio = ?`, valores);
    }

    for (const item of dados.itens ?? []) {
        // available_quantity = 0 no ML pausa o item; reflete isso no status local.
        const statusItem = item.status_anuncio_item ?? (Number(item.quantidade_anuncio_item) === 0 ? "pausado" : undefined);
        const setItem: string[] = ["quantidade_anuncio_item = ?"];
        const valoresItem: unknown[] = [item.quantidade_anuncio_item];
        if (!ignorarPreco) {
            setItem.unshift("valor_venda_anuncio_item = ?");
            valoresItem.unshift(item.valor_venda_anuncio_item);
        }
        if (statusItem) { setItem.push("status_anuncio_item = ?"); valoresItem.push(statusItem); }
        valoresItem.push(item.id_anuncio_item, idAnuncio);
        await db.query(
            `update anuncio_item set ${setItem.join(", ")} where id_anuncio_item = ? and id_anuncio = ?`,
            valoresItem,
        );

        // Galeria própria do item: cada MLB tem a sua no ML, então cada um também tem a sua aqui.
        // Ausente = não mexe (edição que não tocou em imagens dele).
        if (item.imagens !== undefined) {
            await db.query(`delete from imagem where id_anuncio_item = ?`, [item.id_anuncio_item]);
            const ordenadas = [...item.imagens].sort((a, b) => a.ordem_exibicao_imagem - b.ordem_exibicao_imagem);
            for (let i = 0; i < ordenadas.length; i++) {
                await db.query(
                    `insert into imagem (id_anuncio_item, url_imagem, ordem_exibicao_imagem) values (?, ?, ?)`,
                    [item.id_anuncio_item, ordenadas[i].url_imagem, i],
                );
            }
        }
    }

    return buscarAnuncioDetalhe(idAnuncio);
};

// Altera apenas o status do anúncio (ação rápida de pausar/ativar/encerrar).
// Retorna os avisos que o ML devolveu junto do 200. Aqui o payload é só status, então não há risco
// de preço ignorado — mas um 200 com warning continua sendo informação que o usuário precisa ver.
export const alterarStatusAnuncio = async (
    idAnuncio: number,
    status: "ativo" | "pausado" | "encerrado",
): Promise<string[]> => {
    const detalhe = await buscarAnuncioDetalhe(idAnuncio);
    const avisos: AvisoMercadoLivre[] = [];

    if (isAnuncioFamilia(detalhe.codigo_anuncio)) {
        // Pai de família: aplica o status em cada MLB membro individualmente. Um membro pode
        // recusar (ex.: ativar com available_quantity 0), então cada PUT é isolado — os que
        // derem certo são gravados no banco, e o status do pai reflete o estado REAL resultante,
        // nunca o solicitado às cegas, para o banco não divergir do que ficou no ML.
        const accessToken = await obterTokenAcessoMercadoLivre();
        const statusFinal = new Map<number, "ativo" | "pausado" | "encerrado">();
        const falhas: string[] = [];

        for (const item of detalhe.itens) {
            if (!isCodigoMLB(item.codigo_anuncio_item)) continue;
            try {
                const resposta = await atualizarAnuncioMercadoLivre(accessToken, item.codigo_anuncio_item, {
                    status: STATUS_LOCAL_PARA_ML[status],
                });
                avisos.push(...extrairAvisosMercadoLivre(resposta));
                statusFinal.set(item.id_anuncio_item, status);
                await db.query(`update anuncio_item set status_anuncio_item = ? where id_anuncio_item = ?`, [
                    status,
                    item.id_anuncio_item,
                ]);
            } catch (erro) {
                statusFinal.set(item.id_anuncio_item, item.status_anuncio_item);
                const motivo = (erro as ErroController)?.message ?? "erro desconhecido";
                falhas.push(`${item.codigo_anuncio_item}: ${motivo}`);
            }
        }

        const agregado: "ativo" | "pausado" | "encerrado" = statusFinal.size === 0
            ? status
            : [...statusFinal.values()].includes("ativo")
                ? "ativo"
                : [...statusFinal.values()].includes("pausado")
                    ? "pausado"
                    : "encerrado";

        await db.query(`update anuncio set status_anuncio = ? where id_anuncio = ?`, [agregado, idAnuncio]);

        if (falhas.length > 0) {
            throw {
                status: 502,
                message: `Não foi possível alterar o status de ${falhas.length} anúncio(s) da família: ${falhas.join("; ")}`,
                details: formatarAvisos(avisos),
            };
        }

        return formatarAvisos(avisos);
    } else if (isCodigoMLB(detalhe.codigo_anuncio)) {
        const accessToken = await obterTokenAcessoMercadoLivre();
        const resposta = await atualizarAnuncioMercadoLivre(accessToken, detalhe.codigo_anuncio, {
            status: STATUS_LOCAL_PARA_ML[status],
        });
        avisos.push(...extrairAvisosMercadoLivre(resposta));
    }

    await db.query(`update anuncio set status_anuncio = ? where id_anuncio = ?`, [status, idAnuncio]);

    return formatarAvisos(avisos);
};

// ======================= SINCRONIZAÇÃO INDIVIDUAL =======================

// Resolve o id_anuncio local a partir de um código MLB de item recebido do ML (ex.: numa
// notificação de webhook "items"/"items_prices" — ver #43). Cobre os dois formatos em que um MLB
// de item aparece: como o próprio codigo_anuncio do anúncio (avulso ou com variações nativas do
// ML) ou como codigo_anuncio_item de um membro de família (anuncio_item.codigo_anuncio_item).
// Devolve null quando o item ainda não foi sincronizado localmente nenhuma vez — nesse caso não há
// o que atualizar; ele só aparece depois do próximo sync completo (#21/#22).
export const buscarIdAnuncioPorCodigoItemML = async (codigoItemML: string): Promise<number | null> => {
    const porAnuncio = (await db.query(
        `select id_anuncio from anuncio where codigo_anuncio = ? limit 1`,
        [codigoItemML],
    )) as { id_anuncio: number }[];
    if (porAnuncio[0]) return porAnuncio[0].id_anuncio;

    const porItem = (await db.query(
        `select id_anuncio from anuncio_item where codigo_anuncio_item = ? limit 1`,
        [codigoItemML],
    )) as { id_anuncio: number }[];
    return porItem[0]?.id_anuncio ?? null;
};

// Recarrega do ML apenas UM anúncio local, sem varrer a conta inteira (que custa uma requisição de
// descrição por anúncio). Reaproveita os mesmos persistidores do sync em lote, então título, preço,
// quantidade, status, descrição e galeria ficam com a mesma forma nos dois caminhos. Os vínculos
// locais (id_produto no item, id_familia/id_produto no anúncio) são preservados: upsertAnuncio e
// upsertAnuncioItem não tocam nessas colunas ao atualizar.
export const sincronizarAnuncioIndividual = async (idAnuncio: number): Promise<AnuncioComItens> => {
    const detalhe = await buscarAnuncioDetalhe(idAnuncio);
    const accessToken = await obterTokenAcessoMercadoLivre();

    // Anúncio-pai de família: o codigo_anuncio é "FAM-{familyId}", não um MLB. Os MLBs reais estão
    // nos itens, então a busca vai por eles.
    if (isAnuncioFamilia(detalhe.codigo_anuncio)) {
        const codigos = detalhe.itens
            .filter((i) => isCodigoMLB(i.codigo_anuncio_item))
            .map((i) => i.codigo_anuncio_item);

        if (codigos.length === 0) {
            throw { status: 400, message: "Este anúncio de família não tem anúncios do Mercado Livre vinculados." };
        }

        const membros: AnuncioML[] = [];
        for (let i = 0; i < codigos.length; i += LOTE_ML) {
            membros.push(...await buscarAnunciosEmLoteMercadoLivre(accessToken, codigos.slice(i, i + LOTE_ML)));
        }

        if (membros.length === 0) {
            throw { status: 404, message: "Nenhum anúncio deste grupo foi encontrado no Mercado Livre." };
        }

        await persistirAnuncioFamilia(accessToken, detalhe.codigo_anuncio.slice(PREFIXO_FAMILIA.length), membros);
        return buscarAnuncioDetalhe(idAnuncio);
    }

    if (!/^MLB/i.test(detalhe.codigo_anuncio)) {
        throw { status: 400, message: "Este anúncio ainda não foi publicado no Mercado Livre." };
    }

    const [anuncioML] = await buscarAnunciosEmLoteMercadoLivre(accessToken, [detalhe.codigo_anuncio]);
    if (!anuncioML) {
        throw { status: 404, message: "Anúncio não encontrado no Mercado Livre." };
    }

    if (anuncioML.variations && anuncioML.variations.length > 0) {
        await persistirAnuncioComVariacoes(accessToken, anuncioML);
    } else {
        await persistirAnuncioAvulso(accessToken, anuncioML);
    }

    return buscarAnuncioDetalhe(idAnuncio);
};

// ======================= EXCLUSÃO =======================

// Remove o anúncio do banco local E o apaga de vez no Mercado Livre; anuncio_item e imagem caem em
// cascata (ver kanzas-bd.sql). Excluir no ML é um PUT { deleted: "true" } que só é aceito sobre um
// item já encerrado, então a ordem exigida pela API é a mesma cobrada aqui: um anúncio ativo ou
// pausado precisa ser encerrado antes. Rascunho (nunca publicado, sem MLB) sai só do banco.
//
// O ML vai primeiro: se ele recusar, o registro local fica de pé e a operação pode ser repetida.
// Apagar o local antes deixaria um item órfão no ML sem nenhuma tela para alcançá-lo de novo.
export const excluirAnuncio = async (idAnuncio: number): Promise<void> => {
    const detalhe = await buscarAnuncioDetalhe(idAnuncio);

    if (detalhe.status_anuncio === "ativo" || detalhe.status_anuncio === "pausado") {
        throw {
            status: 400,
            message: "Encerre o anúncio antes de excluí-lo: ele ainda está publicado no Mercado Livre.",
        };
    }

    // Anúncio-pai de família: o MLB de cada membro está nos itens, o codigo_anuncio é "FAM-{id}".
    const codigos = isAnuncioFamilia(detalhe.codigo_anuncio)
        ? detalhe.itens.map((item) => item.codigo_anuncio_item).filter(isCodigoMLB)
        : [detalhe.codigo_anuncio].filter(isCodigoMLB);

    if (codigos.length > 0) {
        const accessToken = await obterTokenAcessoMercadoLivre();
        const falhas: string[] = [];

        // Cada MLB é isolado, como em alterarStatusAnuncio: um membro recusado não pode impedir a
        // exclusão dos outros nem, muito menos, apagar o registro local dos que continuam no ML.
        for (const codigo of codigos) {
            try {
                await excluirAnuncioMercadoLivre(accessToken, codigo);
            } catch (erro) {
                falhas.push(`${codigo}: ${(erro as ErroController)?.message ?? "erro desconhecido"}`);
            }
        }

        if (falhas.length > 0) {
            throw {
                status: 502,
                message: `Não foi possível excluir ${falhas.length} anúncio(s) no Mercado Livre: ${falhas.join("; ")}`,
            };
        }
    }

    await db.query(`delete from anuncio where id_anuncio = ?`, [idAnuncio]);
};

// Um anúncio pode sumir do ML sem passar pelo botão de excluir daqui: o vendedor apaga pelo site, ou
// o próprio ML descarta itens encerrados depois de um tempo. Quando isso acontece chega uma
// notificação "items" (#43), e ressincronizar não resolve — o registro local ficaria para sempre
// como encerrado apontando para um item que não existe mais.
//
// A checagem usa o mesmo multiget do sync: item apagado volta com "deleted" em sub_status, e item já
// descartado de vez não volta (o multiget só entrega os code 200). Nos dois casos ele saiu do ML.
// Devolve true quando removeu algo, para quem chamou não ressincronizar em seguida.
export const removerAnuncioExcluidoNoML = async (
    idAnuncio: number,
    codigoItemML: string,
): Promise<boolean> => {
    const accessToken = await obterTokenAcessoMercadoLivre();
    const [item] = await buscarAnunciosEmLoteMercadoLivre(accessToken, [codigoItemML]);

    const saiuDoML = !item || (item.sub_status ?? []).includes("deleted");
    if (!saiuDoML) return false;

    const detalhe = await buscarAnuncioDetalhe(idAnuncio);

    // Família: só o membro notificado saiu. Os irmãos seguem publicados, então o pai fica — a menos
    // que este fosse o último MLB do grupo, caso em que não sobra anúncio nenhum para representar.
    if (isAnuncioFamilia(detalhe.codigo_anuncio)) {
        const restantes = detalhe.itens.filter(
            (i) => isCodigoMLB(i.codigo_anuncio_item) && i.codigo_anuncio_item !== codigoItemML,
        );

        if (restantes.length > 0) {
            await db.query(`delete from anuncio_item where id_anuncio = ? and codigo_anuncio_item = ?`, [
                idAnuncio,
                codigoItemML,
            ]);
            return true;
        }
    }

    await db.query(`delete from anuncio where id_anuncio = ?`, [idAnuncio]);
    return true;
};
