import { Request, Response } from "express";
import { db } from "../utils/banco.js";
import { ErroController } from "../models/utils.js";

const responderErro = (res: Response, error: unknown) => {
  const erro = error as ErroController;
  console.error(error);
  return res.status(erro.status || 500).json({
    error: erro.message || "Erro interno",
    details: erro.details,
  });
};

export const buscaTodasFamilias = async (req: Request, res: Response) => {
  try {
    const rows = await db.query(
      `select
        f.id_familia,
        f.nome_familia,
        count(p.id_produto) as total_produtos,
        coalesce(sum(p.quantidade_produto), 0) as total_estoque
      from familia f
      left join produto p on p.id_familia = f.id_familia
      group by f.id_familia
      order by f.nome_familia asc`,
    );
    return res.status(200).json({ families: rows });
  } catch (error) {
    return responderErro(res, error);
  }
};

export const buscarFamilia = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    const familias = (await db.query(
      `select id_familia, nome_familia from familia where id_familia = ?`,
      [id],
    )) as { id_familia: number; nome_familia: string }[];

    if (familias.length === 0) {
      return res.status(404).json({ error: "Família não encontrada" });
    }

    const produtos = (await db.query(
      `select
        id_produto,
        id_familia,
        id_categoria,
        nome_produto,
        quantidade_produto,
        custo_produto,
        sku_produto,
        gtin_produto,
        ncm_produto,
        cest_produto,
        altura_embalagem_produto,
        largura_embalagem_produto,
        comprimento_embalagem_produto,
        peso_embalagem_produto
      from produto
      where id_familia = ?
      order by nome_produto asc`,
      [id],
    )) as { id_produto: number }[];

    // Atributos de todos os membros, em lote — usado pelo fluxo de criação de anúncio (issue #15)
    // para saber quais atributos variam entre os membros e quais faltam preencher.
    const idsProdutos = produtos.map((p) => p.id_produto);
    const atributosPorProduto: Record<number, unknown[]> = {};
    if (idsProdutos.length > 0) {
      const atributos = (await db.query(
        `select pao.id_produto, a.id_atributo, a.nome_atributo, a.codigo_atributo_ml,
                pao.valor_produto_atributo_opcao as valor
         from produto_atributo_opcao pao
         join atributo a on a.id_atributo = pao.id_atributo
         where pao.id_produto in (${idsProdutos.map(() => "?").join(",")})
         order by a.nome_atributo asc`,
        idsProdutos,
      )) as { id_produto: number }[];
      for (const attr of atributos) {
        const key = Number(attr.id_produto);
        if (!atributosPorProduto[key]) atributosPorProduto[key] = [];
        atributosPorProduto[key].push(attr);
      }
    }

    const produtosComAtributos = produtos.map((p) => ({
      ...p,
      atributos: atributosPorProduto[p.id_produto] ?? [],
    }));

    return res.status(200).json({ familia: familias[0], produtos: produtosComAtributos });
  } catch (error) {
    return responderErro(res, error);
  }
};

export const cadastrarFamilia = async (req: Request, res: Response) => {
  try {
    const { nomeFamilia, idsProdutos } = req.body;

    if (!nomeFamilia?.trim()) {
      return res.status(400).json({ error: "Nome da família é obrigatório" });
    }

    const resultado = (await db.query(
      `insert into familia (nome_familia) values (?)`,
      [nomeFamilia.trim()],
    )) as { insertId: number };

    const idFamilia = resultado.insertId;

    if (Array.isArray(idsProdutos) && idsProdutos.length > 0) {
      const ids = idsProdutos.map(Number).filter((n) => !isNaN(n));
      if (ids.length > 0) {
        await db.query(
          `update produto set id_familia = ? where id_produto in (${ids.map(() => "?").join(",")})`,
          [idFamilia, ...ids],
        );
      }
    }

    return res.status(201).json({ message: "Família criada com sucesso", idFamilia });
  } catch (error) {
    const err = error as { errno?: number };
    if (err.errno === 1062) {
      return res.status(409).json({ error: "Já existe uma família com esse nome." });
    }
    return responderErro(res, error);
  }
};

export const editarFamilia = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { nomeFamilia } = req.body;

    if (!nomeFamilia?.trim()) {
      return res.status(400).json({ error: "Nome da família é obrigatório" });
    }

    const resultado = (await db.query(
      `update familia set nome_familia = ? where id_familia = ?`,
      [nomeFamilia.trim(), id],
    )) as { affectedRows: number | bigint };

    if (Number(resultado.affectedRows) === 0) {
      return res.status(404).json({ error: "Família não encontrada" });
    }

    return res.status(200).json({ message: "Família atualizada com sucesso" });
  } catch (error) {
    return responderErro(res, error);
  }
};

export const vincularProduto = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { idProduto } = req.body;

    if (!idProduto) {
      return res.status(400).json({ error: "idProduto é obrigatório" });
    }

    const resultado = (await db.query(
      `update produto set id_familia = ? where id_produto = ?`,
      [id, idProduto],
    )) as { affectedRows: number | bigint };

    if (Number(resultado.affectedRows) === 0) {
      return res.status(404).json({ error: "Produto não encontrado" });
    }

    return res.status(200).json({ message: "Produto vinculado à família" });
  } catch (error) {
    return responderErro(res, error);
  }
};

export const desvincularProduto = async (req: Request, res: Response) => {
  try {
    const { idProduto } = req.params;

    const resultado = (await db.query(
      `update produto set id_familia = null where id_produto = ?`,
      [idProduto],
    )) as { affectedRows: number | bigint };

    if (Number(resultado.affectedRows) === 0) {
      return res.status(404).json({ error: "Produto não encontrado" });
    }

    return res.status(200).json({ message: "Produto desvinculado da família" });
  } catch (error) {
    return responderErro(res, error);
  }
};

export const deletarFamilia = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    const resultado = (await db.query(
      `delete from familia where id_familia = ?`,
      [id],
    )) as { affectedRows: number | bigint };

    if (Number(resultado.affectedRows) === 0) {
      return res.status(404).json({ error: "Família não encontrada" });
    }

    return res.status(200).json({ message: "Família deletada com sucesso" });
  } catch (error) {
    return responderErro(res, error);
  }
};
