import { Request, Response } from "express";
import { parseNFeXmlDireto } from "../utils/xml.js";
import { db } from "../utils/banco.js";
import { ProductModel } from "../models/produtos.js";
import { atualizarDadosParaAnuncio, buscarProdutosPorTermo, CAMPOS_EMBALAGEM, CampoEmbalagem, registrarOpcaoDigitada, serviceCadastrarProdutoManual, serviceEditarProduto, validarValoresDeLista } from "../services/produtos.js";
import { StatusCode } from "../utils/http-helper.js";
import { ErroController } from "../models/utils.js";

export const buscarProduto = async (req: Request, res: Response) => {
  let conn;
  try {
    const { id } = req.params;
    conn = await db.getConnection();

    const produtos = (await conn.query(
      `SELECT p.*, c.nome_categoria, f.nome_familia
       FROM produto p
       JOIN categoria c ON c.id_categoria = p.id_categoria
       LEFT JOIN familia f ON f.id_familia = p.id_familia
       WHERE p.id_produto = ?`,
      [id],
    )) as any[];

    if (produtos.length === 0) {
      return res.status(404).json({ error: "Produto não encontrado" });
    }

    const atributos = await conn.query(
      `SELECT a.id_atributo, a.nome_atributo, pao.valor_produto_atributo_opcao AS valor,
              COALESCE(u_pao.nome_unidade, u_a.nome_unidade) AS nome_unidade
       FROM produto_atributo_opcao pao
       JOIN atributo a ON a.id_atributo = pao.id_atributo
       LEFT JOIN unidade u_pao ON u_pao.id_unidade = pao.id_unidade
       LEFT JOIN unidade u_a ON u_a.id_unidade = a.id_unidade
       WHERE pao.id_produto = ?
       ORDER BY a.nome_atributo ASC`,
      [id],
    );

    const entradas = await conn.query(
      `SELECT e.id_entrada_estoque, e.origem_entrada_estoque, e.chave_nfe_entrada_estoque,
              e.fornecedor_entrada_estoque, e.data_entrada_estoque, e.observacao_entrada_estoque,
              ei.quantidade_entrada_estoque_item, ei.custo_unitario_entrada_item
       FROM entrada_estoque_item ei
       JOIN entrada_estoque e ON e.id_entrada_estoque = ei.id_entrada_estoque
       WHERE ei.id_produto = ?
       ORDER BY e.data_entrada_estoque DESC`,
      [id],
    );

    return res.status(200).json({ produto: produtos[0], atributos, entradas });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "Erro interno" });
  } finally {
    conn?.release();
  }
};

export const buscaTodosProdutos = async (req: Request, res: Response) => {
  let conn;
  try {
    conn = await db.getConnection();
    const rows = await conn.query("SELECT * from produto");
    res.status(200).json({ produtos: rows });
  } catch (error) {
    console.error(error);
  } finally {
    conn?.release();
  }
};

// ── Busca de produtos por nome ou GTIN, usada pelo campo de SKU nas telas de cadastro ─────────
export const buscarProdutosParaSku = async (req: Request, res: Response) => {
  try {
    const termo = typeof req.query.q === "string" ? req.query.q : "";
    const produtos = await buscarProdutosPorTermo(termo);
    return res.status(200).json({ produtos });
  } catch (error) {
    console.error(error);
    return res.status(StatusCode.serverError).json({ error: "Erro interno" });
  }
};

export const cadastrarProduto = async (req: Request, res: Response) => {
  try {
    const { produtos } = req.body;
    const { status, message } = await serviceCadastrarProdutoManual(produtos);
    res.status(status).json(message);
  } catch (error) {
    console.error(error);
    return res.status(StatusCode.serverError).json({ error: "Erro interno" });
  }
};

// ── Recebe XML da NF-e enviado pelo usuário e retorna dados parseados ─────────
export const uploadXmlNFe = async (req: Request, res: Response) => {
  try {
    const { xml } = req.body;
    if (!xml || typeof xml !== "string") {
      return res
        .status(400)
        .json({ error: "Envie o conteúdo do XML no campo 'xml'." });
    }
    const nfeData = parseNFeXmlDireto(xml);
    return res.json(nfeData);
  } catch (error: any) {
    console.error("Erro ao processar XML:", error);
    return res
      .status(422)
      .json({ error: error?.message ?? "Erro ao processar o XML." });
  }
};

// ── Salva NF-e revisada no estoque ────────────────────────────────────────────
export const cadastrarPorNFe = async (req: Request, res: Response) => {
  let conn;
  try {
    const { chave_nfe, fornecedor, data_emissao, itens } = req.body;

    if (
      !chave_nfe ||
      !fornecedor ||
      !Array.isArray(itens) ||
      itens.length === 0
    ) {
      return res.status(400).json({ error: "Dados da NF-e incompletos" });
    }

    const chaveClean = String(chave_nfe).replace(/\D/g, "");

    // Lista fechada dos atributos do ML (validarValoresDeLista): checa antes de abrir a transação,
    // para a nota inteira ser recusada com a mensagem do atributo em vez de um 500 genérico.
    try {
      for (const item of itens) {
        await validarValoresDeLista(db, (item.atributos ?? []) as { id_atributo: number; valor: string }[]);
      }
    } catch (erro) {
      const e = erro as ErroController;
      return res.status(e.status || 400).json({ error: e.message || "Valor de atributo inválido" });
    }

    conn = await db.getConnection();

    await conn.beginTransaction();

    // Reaproveita a entrada da nota se ela já existe (cadastro parcial anterior); senão cria.
    // Assim, reimportar a mesma NF-e não falha: apenas completa os itens que faltaram.
    const entradasExistentes = (await conn.query(
      `SELECT id_entrada_estoque FROM entrada_estoque WHERE chave_nfe_entrada_estoque = ? LIMIT 1`,
      [chaveClean],
    )) as any[];

    let idEntrada: number;
    if (entradasExistentes.length > 0) {
      idEntrada = Number(entradasExistentes[0].id_entrada_estoque);
    } else {
      const entradaResult = (await conn.query(
        `INSERT INTO entrada_estoque
                  (origem_entrada_estoque, chave_nfe_entrada_estoque, fornecedor_entrada_estoque, data_entrada_estoque, observacao_entrada_estoque)
               VALUES (?, ?, ?, ?, ?)`,
        ["NFE", chaveClean, fornecedor, data_emissao || new Date(), "Importado via NF-e"],
      )) as any;
      idEntrada = Number(entradaResult.insertId);
    }

    // Produtos cujo item desta nota JÁ foi lançado num import anterior. Itens criados nesta execução
    // não entram aqui, então linhas duplicadas dentro da própria nota continuam sendo lançadas.
    const itensJaLancados = (await conn.query(
      `SELECT id_produto FROM entrada_estoque_item WHERE id_entrada_estoque = ?`,
      [idEntrada],
    )) as any[];
    const idsJaNaEntrada = new Set<number>(itensJaLancados.map((r) => Number(r.id_produto)));

    const produtosProcessados: {
      id_produto: number;
      nome: string;
      novo: boolean;
    }[] = [];
    const produtosIgnorados: { id_produto: number; nome: string }[] = [];

    for (const item of itens) {
      let idProduto: number | null = null;
      let produtoNovo = false;

      // Produto já cadastrado? SKU é a identidade única do produto no banco (uk_produto_sku) — se já
      // existe um produto com este SKU, é o mesmo produto: soma a quantidade a ele automaticamente,
      // sem perguntar nada. O GTIN não entra nessa checagem (é opcional e não-único); a tela de
      // cadastro já ajuda o usuário a achar o SKU certo via busca por nome/EAN antes de enviar.
      const skuItem = item.sku ? String(item.sku).trim() : "";
      if (skuItem) {
        const bySku = (await conn.query(
          `SELECT id_produto FROM produto WHERE sku_produto = ? LIMIT 1`,
          [skuItem],
        )) as any[];
        if (bySku.length > 0) idProduto = Number(bySku[0].id_produto);
      }

      if (!idProduto) {
        // Novo produto: usa o SKU do fornecedor quando disponível (permite casar reimportações
        // futuras por SKU); senão deriva do GTIN; sem ambos, gera SKU único.
        const sku = skuItem
          ? skuItem
          : item.gtin
            ? `NFE-${String(item.gtin).substring(0, 13)}`
            : `NFE-${Date.now()}-${Math.random().toString(36).substring(2, 5).toUpperCase()}`;

        if (!item.id_categoria) {
          await conn.rollback();
          return res.status(400).json({ error: `Item "${item.nome_produto}" sem categoria definida.` });
        }

        const insResult = (await conn.query(
          `INSERT INTO produto
                        (id_categoria, nome_produto, quantidade_produto, custo_produto, sku_produto, gtin_produto, ncm_produto, cest_produto)
                     VALUES (?, ?, 0, ?, ?, ?, ?, ?)`,
          [
            Number(item.id_categoria),
            item.nome_produto,
            Number(item.custo_unitario ?? 0),
            sku,
            item.gtin ?? null,
            item.ncm ?? null,
            item.cest ?? null,
          ],
        )) as any;
        idProduto = Number(insResult.insertId);
        produtoNovo = true;

        if (item.atributos?.length) {
          for (const attr of item.atributos as { id_atributo: number; valor: string }[]) {
            if (!attr.valor?.trim()) continue;
            await conn.query(
              `INSERT INTO produto_atributo_opcao (id_produto, id_atributo, valor_produto_atributo_opcao)
               VALUES (?, ?, ?)
               ON DUPLICATE KEY UPDATE valor_produto_atributo_opcao = VALUES(valor_produto_atributo_opcao)`,
              [idProduto, attr.id_atributo, attr.valor.trim()],
            );
            await registrarOpcaoDigitada(conn, attr.id_atributo, attr.valor);
          }
        }
      }

      // Item deste produto já lançado nesta nota num import anterior → ignora (não duplica estoque
      // nem cria item repetido). Produto recém-criado nunca está no conjunto, então sempre entra.
      if (idsJaNaEntrada.has(idProduto)) {
        produtosIgnorados.push({ id_produto: idProduto, nome: item.nome_produto });
        continue;
      }

      await conn.query(
        "UPDATE produto SET quantidade_produto = quantidade_produto + ? WHERE id_produto = ?",
        [Number(item.quantidade), idProduto],
      );

      await conn.query(
        `INSERT INTO entrada_estoque_item
                    (id_entrada_estoque, id_produto, quantidade_entrada_estoque_item, custo_unitario_entrada_item)
                 VALUES (?, ?, ?, ?)`,
        [
          idEntrada,
          idProduto,
          Number(item.quantidade),
          Number(item.custo_unitario ?? 0),
        ],
      );

      produtosProcessados.push({ id_produto: idProduto, nome: item.nome_produto, novo: produtoNovo });
      idsJaNaEntrada.add(idProduto); // evita duplicar caso o mesmo produto apareça 2x no payload
    }

    await conn.commit();

    // Nada novo: a nota e todos os seus itens já estavam cadastrados.
    if (produtosProcessados.length === 0) {
      return res.status(200).json({
        message: "Esta NF-e e todos os seus itens já haviam sido cadastrados. Nada foi alterado.",
        ja_cadastrada: true,
        id_entrada_estoque: idEntrada,
        ignorados: produtosIgnorados.length,
        produtos: [],
      });
    }

    const mensagem = produtosIgnorados.length > 0
      ? `${produtosProcessados.length} item(ns) cadastrado(s). ${produtosIgnorados.length} já constava(m) nesta nota e foi(ram) ignorado(s).`
      : "NF-e cadastrada com sucesso.";

    return res.status(201).json({
      message: mensagem,
      id_entrada_estoque: idEntrada,
      ignorados: produtosIgnorados.length,
      produtos: produtosProcessados,
    });
  } catch (error: any) {
    await conn?.rollback();
    console.error("Erro ao cadastrar NF-e:", error);

    // Violação de unicidade (ex.: dois envios simultâneos da mesma nota) → mensagem amigável,
    // sem expor SQL/chave. O fluxo normal já reaproveita a entrada existente.
    if (error?.errno === 1062 || error?.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        error: "Esta entrada já foi registrada. Recarregue a página e confira o histórico do produto.",
      });
    }

    return res.status(500).json({
      error: "Não foi possível salvar a NF-e. Tente novamente; se o problema persistir, contate o suporte.",
    });
  } finally {
    conn?.release();
  }
};

export const editarProduto = async (req: Request, res: Response) => {
  try {
    const { produto } = req.body;
    const { status, message } = await serviceEditarProduto(produto);
    res.status(status).json(message);
  } catch (error) {
    console.error(error);
    return res.status(StatusCode.serverError).json({ error: "Erro interno" });
  }
};

// Edição pontual a partir da tela de criação de anúncio: só atributos e custo unitário.
export const editarDadosAnuncioProduto = async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ error: "id inválido" });
    }

    const { atributos, custo_produto, embalagem } = req.body as {
      atributos?: { id_atributo: number; valor: string }[];
      custo_produto?: number | null;
      embalagem?: Partial<Record<CampoEmbalagem, number | null>>;
    };

    if (atributos !== undefined && !Array.isArray(atributos)) {
      return res.status(400).json({ error: "atributos deve ser uma lista" });
    }

    if (custo_produto !== undefined && custo_produto !== null && !(Number(custo_produto) >= 0)) {
      return res.status(400).json({ error: "Custo unitário inválido" });
    }

    // Só as medidas conhecidas passam adiante; um campo qualquer no corpo não vira coluna no UPDATE.
    const medidas: Partial<Record<CampoEmbalagem, number | null>> = {};
    for (const campo of CAMPOS_EMBALAGEM) {
      if (embalagem && campo in embalagem) medidas[campo] = embalagem[campo] ?? null;
    }

    const atualizados = await atualizarDadosParaAnuncio(id, {
      atributos,
      custo_produto: custo_produto === undefined ? undefined : custo_produto === null ? null : Number(custo_produto),
      embalagem: medidas,
    });

    return res.status(200).json({ atributos: atualizados });
  } catch (error) {
    const erro = error as { status?: number; message?: string };
    console.error(error);
    return res.status(erro.status || StatusCode.serverError).json({ error: erro.message || "Erro interno" });
  }
};

export const buscarDependentesProduto = async (req: Request, res: Response) => {
  let conn;
  try {
    const { id } = req.params;
    conn = await db.getConnection();

    const familias = (await conn.query(
      `SELECT f.id_familia, f.nome_familia
       FROM produto p
       JOIN familia f ON f.id_familia = p.id_familia
       WHERE p.id_produto = ?`,
      [id],
    )) as any[];

    const anunciosIndividuais = (await conn.query(
      `SELECT id_anuncio, titulo_anuncio, status_anuncio, codigo_anuncio
       FROM anuncio
       WHERE id_produto = ? AND tipo_origem_anuncio = 'produto'`,
      [id],
    )) as any[];

    const variacoes = (await conn.query(
      `SELECT a.id_anuncio, a.titulo_anuncio, a.status_anuncio, a.codigo_anuncio,
              ai.id_anuncio_item
       FROM anuncio_item ai
       JOIN anuncio a ON a.id_anuncio = ai.id_anuncio
       WHERE ai.id_produto = ?`,
      [id],
    )) as any[];

    return res.status(200).json({
      familia: familias[0] ?? null,
      anuncios_individuais: anunciosIndividuais,
      variacoes_anuncio: variacoes,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "Erro interno" });
  } finally {
    conn?.release();
  }
};

export const deletarProduto = async (req: Request, res: Response) => {
  let conn;
  try {
    const { id } = req.params;
    conn = await db.getConnection();
    await conn.beginTransaction();

    const anunciosAtivos = (await conn.query(
      `SELECT id_anuncio FROM anuncio
       WHERE id_produto = ? AND tipo_origem_anuncio = 'produto'
         AND status_anuncio IN ('rascunho', 'ativo', 'pausado')`,
      [id],
    )) as any[];

    if (anunciosAtivos.length > 0) {
      await conn.rollback();
      return res.status(409).json({
        error: "Produto possui anúncios individuais ativos. Encerre-os antes de excluir.",
      });
    }

    await conn.query(`DELETE FROM anuncio_item WHERE id_produto = ?`, [id]);

    const entradasVinculadas = (await conn.query(
      `SELECT DISTINCT id_entrada_estoque FROM entrada_estoque_item WHERE id_produto = ?`,
      [id],
    )) as { id_entrada_estoque: number }[];

    await conn.query(`DELETE FROM entrada_estoque_item WHERE id_produto = ?`, [id]);

    for (const { id_entrada_estoque } of entradasVinculadas) {
      const restantes = (await conn.query(
        `SELECT COUNT(*) as total FROM entrada_estoque_item WHERE id_entrada_estoque = ?`,
        [id_entrada_estoque],
      )) as { total: number | bigint }[];
      if (Number(restantes[0].total) === 0) {
        await conn.query(`DELETE FROM entrada_estoque WHERE id_entrada_estoque = ?`, [id_entrada_estoque]);
      }
    }

    const resultado = (await conn.query(
      `DELETE FROM produto WHERE id_produto = ?`,
      [id],
    )) as { affectedRows: number | bigint };

    if (Number(resultado.affectedRows) === 0) {
      await conn.rollback();
      return res.status(404).json({ error: "Produto não encontrado" });
    }

    await conn.commit();
    return res.status(200).json({ message: "Produto deletado com sucesso" });
  } catch (error) {
    await conn?.rollback();
    console.error(error);
    return res.status(500).json({ error: "Erro interno" });
  } finally {
    conn?.release();
  }
};
