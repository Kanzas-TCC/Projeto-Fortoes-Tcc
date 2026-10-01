import { Request, Response } from "express";
import { db } from "../utils/banco.js";
import { buscarAtributosCategoriaMercadoLivre, buscarCategoriaMercadoLivrePorId, obterTokenAcessoMercadoLivre } from "../utils/mercadoLivre.js";
import { buscarCategoriasPorNomeML } from "../utils/arvoreCategoriasML.js";
import { AtributoCategoriaMercadoLivre } from "../models/mercadoLivre.js";
import { ErroController } from "../models/utils.js";

// Dimensões e peso da embalagem (SELLER_PACKAGE_*) são medidas do produto físico, não da categoria:
// ficam em colunas de `produto` e o payload do anúncio as monta em services/anuncios.ts. Aqui elas
// só são explicitamente barradas — o ML as devolve entre os atributos da categoria, e deixá-las
// entrar criaria um campo de atributo por categoria para um dado que é do produto, além de duplicar
// o valor no payload.
const ATRIBUTOS_EMBALAGEM_ML = [
  "SELLER_PACKAGE_HEIGHT",
  "SELLER_PACKAGE_WIDTH",
  "SELLER_PACKAGE_LENGTH",
  "SELLER_PACKAGE_WEIGHT",
];

const ehAtributoDeEmbalagem = (id: string) => ATRIBUTOS_EMBALAGEM_ML.includes(id);

// Só os relevantes pra publicar/validar: obrigatórios ou usáveis como variação. O ML retorna
// dezenas de atributos técnicos (read-only, ocultos) que não fazem sentido pro usuário cadastrar.
const filtrarAtributosRelevantesML = (atributosML: AtributoCategoriaMercadoLivre[]) =>
  atributosML.filter(
    (a) =>
      !a.tags?.hidden &&
      !a.tags?.read_only &&
      !ehAtributoDeEmbalagem(a.id) &&
      (a.tags?.required || a.tags?.allow_variations),
  );

export const buscaTodasCategorias = async (req: Request, res: Response) => {
  let conn;
  try {
    conn = await db.getConnection();
    const rows = await conn.query(
      `SELECT c.id_categoria, c.codigo_categoria_ml, c.nome_categoria,
              COUNT(ca.id_atributo) as total_atributos
       FROM categoria c
       LEFT JOIN categoria_atributo ca ON ca.id_categoria = c.id_categoria
       GROUP BY c.id_categoria
       ORDER BY c.nome_categoria ASC`,
    );
    res.status(200).json({ categorias: rows });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Erro interno" });
  } finally {
    conn?.release();
  }
};

// Busca ao vivo por nome na árvore real de categorias do Mercado Livre (cacheada em memória) —
// usado pra vincular uma categoria local a uma categoria real do ML na hora de criar/editar, em vez
// de digitar um codigo_categoria_ml sem garantia nenhuma de que existe de fato.
export const buscarCategoriasML = async (req: Request, res: Response) => {
  try {
    const accessToken = await obterTokenAcessoMercadoLivre();

    const idCategoriaMl = (req.query.id || "").toString().trim();
    if (idCategoriaMl) {
      const categoria = await buscarCategoriaMercadoLivrePorId(accessToken, idCategoriaMl);
      return res.status(200).json({ resultado: { category_id: categoria.id, category_name: categoria.name } });
    }

    const termo = (req.query.q || "").toString().trim();
    if (!termo) {
      return res.status(400).json({ error: "Informe o parâmetro de busca ?q= (ou ?id=)" });
    }

    const resultados = await buscarCategoriasPorNomeML(accessToken, termo);

    return res.status(200).json({ resultados });
  } catch (error) {
    const erro = error as ErroController;
    console.error(error);
    return res.status(erro.status || 500).json({ error: erro.message || "Erro interno", details: erro.details });
  }
};

// Busca os atributos relevantes de uma categoria do ML (por codigo_categoria_ml), sem gravar nada
// no banco — usado pra pré-preencher o formulário de criar/editar categoria assim que o usuário
// escolhe a categoria do ML no combobox, antes mesmo de salvar a categoria local.
export const buscarAtributosCategoriaML = async (req: Request, res: Response) => {
  try {
    const idCategoriaMl = (req.query.id || "").toString().trim();
    if (!idCategoriaMl) {
      return res.status(400).json({ error: "Informe o parâmetro ?id= com o código da categoria do Mercado Livre." });
    }

    const accessToken = await obterTokenAcessoMercadoLivre();
    const atributosML = await buscarAtributosCategoriaMercadoLivre(accessToken, idCategoriaMl);
    const relevantes = filtrarAtributosRelevantesML(atributosML);

    // "variante" nunca vem pré-marcado: allow_variations do ML só diz que o atributo É CAPAZ de
    // variar nessa categoria (ex: Cor E Material podem, ambos), não que ele de fato diferencia os
    // membros da família deste vendedor (só Cor, nesse exemplo) — isso só quem cadastra sabe.
    const atributos = relevantes.map((a) => ({
      nome_atributo: a.name,
      codigo_atributo_ml: a.id,
      obrigatorio: !!a.tags?.required,
      // allow_variations é a resposta do ML para "este atributo pode variar nesta categoria?".
      // Guardar isso separado do "variante" escolhido à mão é o que impede marcar como variação um
      // atributo que o ML não agrupa — caso em que a publicação responde 200 e mesmo assim os itens
      // sobem soltos, sem virar família.
      permite_variacao: !!a.tags?.allow_variations,
      variante: false,
      opcoes: a.value_type === "list" ? (a.values ?? []).map((v) => v.name) : [],
      // number_unit (ex.: UNIT_VOLUME) exige unidade — usa a unidade padrão do ML (ex.: "mL") em
      // vez de deixar o cadastro sem unidade nenhuma e divergindo do que o ML aceita.
      unidade_ml: a.value_type === "number_unit" ? a.default_unit ?? null : null,
    }));

    return res.status(200).json({ atributos });
  } catch (error) {
    console.error(error);
    const erro = error as ErroController;
    return res.status(erro.status || 500).json({ error: erro.message || "Erro interno", details: erro.details });
  }
};

export const buscarCategoria = async (req: Request, res: Response) => {
  let conn;
  try {
    const { id } = req.params;
    conn = await db.getConnection();

    const cats = (await conn.query(
      `SELECT id_categoria, codigo_categoria_ml, nome_categoria FROM categoria WHERE id_categoria = ?`,
      [id],
    )) as any[];

    if (cats.length === 0) {
      return res.status(404).json({ error: "Categoria não encontrada" });
    }

    const atributos = await conn.query(
      `SELECT a.id_atributo, a.nome_atributo, a.codigo_atributo_ml, a.id_unidade, u.nome_unidade,
              ca.obrigatorio_categoria_atributo, ca.permite_variacao_categoria_atributo,
              ca.variante_categoria_atributo, ca.ordem_categoria_atributo
       FROM categoria_atributo ca
       JOIN atributo a ON a.id_atributo = ca.id_atributo
       LEFT JOIN unidade u ON u.id_unidade = a.id_unidade
       WHERE ca.id_categoria = ?
       ORDER BY ca.ordem_categoria_atributo ASC`,
      [id],
    ) as any[];

    const opcoesPorAtributo: Record<number, { id_atributo_opcao: number; valor_atributo_opcao: string }[]> = {};
    if (atributos.length > 0) {
      const ids = atributos.map((a: any) => a.id_atributo);
      const opcoes = await conn.query(
        `SELECT id_atributo, id_atributo_opcao, valor_atributo_opcao
         FROM atributo_opcao
         WHERE id_atributo IN (${ids.map(() => "?").join(",")})
         ORDER BY valor_atributo_opcao ASC`,
        ids,
      ) as any[];
      for (const o of opcoes) {
        const key = Number(o.id_atributo);
        if (!opcoesPorAtributo[key]) opcoesPorAtributo[key] = [];
        opcoesPorAtributo[key].push({ id_atributo_opcao: Number(o.id_atributo_opcao), valor_atributo_opcao: o.valor_atributo_opcao });
      }
    }

    const atributosComOpcoes = atributos.map((a: any) => ({
      ...a,
      opcoes: opcoesPorAtributo[Number(a.id_atributo)] ?? [],
    }));

    return res.status(200).json({ categoria: cats[0], atributos: atributosComOpcoes });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "Erro interno" });
  } finally {
    conn?.release();
  }
};

// Importa do Mercado Livre os atributos obrigatorios/de variacao da categoria (ex: Cor, Tamanho
// em "Roupas") e vincula aos atributos locais, preenchendo codigo_atributo_ml — que e o que a
// validacao de anuncio (services/anuncios.ts) usa pra considerar um atributo "de fato do ML" e
// nao so um campo cadastrado localmente sem correspondencia real.
export const importarAtributosMercadoLivre = async (req: Request, res: Response) => {
  let conn;
  try {
    const { id } = req.params;
    conn = await db.getConnection();

    const cats = (await conn.query(
      `SELECT id_categoria, codigo_categoria_ml, nome_categoria FROM categoria WHERE id_categoria = ?`,
      [id],
    )) as { id_categoria: number; codigo_categoria_ml: string | null; nome_categoria: string }[];

    if (cats.length === 0) {
      return res.status(404).json({ error: "Categoria não encontrada" });
    }
    if (!cats[0].codigo_categoria_ml) {
      return res.status(400).json({ error: "Categoria sem vínculo com uma categoria do Mercado Livre (codigo_categoria_ml)." });
    }

    const accessToken = await obterTokenAcessoMercadoLivre();
    const atributosML = await buscarAtributosCategoriaMercadoLivre(accessToken, cats[0].codigo_categoria_ml);

    const relevantes = filtrarAtributosRelevantesML(atributosML);

    await conn.beginTransaction();

    let importados = 0;
    let atualizados = 0;

    for (let i = 0; i < relevantes.length; i++) {
      const attrML = relevantes[i];

      const vinculado = (await conn.query(
        `SELECT id_atributo FROM atributo WHERE codigo_atributo_ml = ?`,
        [attrML.id],
      )) as { id_atributo: number }[];
      const porNome = vinculado.length === 0 ? ((await conn.query(
        `SELECT id_atributo FROM atributo WHERE nome_atributo = ?`,
        [attrML.name],
      )) as { id_atributo: number }[]) : [];

      let idAtributo: number;
      if (vinculado.length > 0) {
        idAtributo = Number(vinculado[0].id_atributo);
        atualizados++;
      } else if (porNome.length > 0) {
        idAtributo = Number(porNome[0].id_atributo);
        await conn.query(`UPDATE atributo SET codigo_atributo_ml = ? WHERE id_atributo = ?`, [attrML.id, idAtributo]);
        atualizados++;
      } else {
        const inserido = (await conn.query(
          `INSERT INTO atributo (nome_atributo, codigo_atributo_ml) VALUES (?, ?)`,
          [attrML.name, attrML.id],
        )) as { insertId: number };
        idAtributo = Number(inserido.insertId);
        importados++;
      }

      const obrigatorio = !!attrML.tags?.required;
      const permiteVariacao = !!attrML.tags?.allow_variations;

      // "variante" nunca vem pré-marcado do ML (allow_variations só diz que o atributo É CAPAZ de
      // variar na categoria, não que de fato diferencia as famílias deste vendedor) — em re-importações
      // preserva o que já foi escolhido manualmente em vez de sobrescrever com false de novo.
      // A exceção é o atributo que o ML deixou de aceitar variando: aí a escolha manual vira uma
      // publicação que sobe os itens soltos, então a reimportação a desmarca.
      await conn.query(
        `INSERT INTO categoria_atributo (id_categoria, id_atributo, obrigatorio_categoria_atributo,
                                         permite_variacao_categoria_atributo, variante_categoria_atributo,
                                         ordem_categoria_atributo)
         VALUES (?, ?, ?, ?, false, ?)
         ON DUPLICATE KEY UPDATE
           obrigatorio_categoria_atributo = VALUES(obrigatorio_categoria_atributo),
           permite_variacao_categoria_atributo = VALUES(permite_variacao_categoria_atributo),
           variante_categoria_atributo = variante_categoria_atributo AND VALUES(permite_variacao_categoria_atributo),
           ordem_categoria_atributo = VALUES(ordem_categoria_atributo)`,
        [id, idAtributo, obrigatorio, permiteVariacao, i + 1],
      );

      if (attrML.value_type === "list" && attrML.values?.length) {
        for (const valor of attrML.values) {
          await conn.query(
            `INSERT IGNORE INTO atributo_opcao (id_atributo, valor_atributo_opcao) VALUES (?, ?)`,
            [idAtributo, valor.name],
          );
        }

        // A lista de um atributo do ML é fechada no cadastro (validarValoresDeLista em
        // services/produtos.ts), então ela precisa ser um espelho fiel da categoria: reimportar
        // também tira o que o ML não aceita mais — inclusive valores promovidos por engano antes
        // de a lista ser fechada. Opção já apontada por algum produto fica (a FK é restrict, e
        // apagá-la reescreveria dado de produto sem o usuário pedir).
        const nomes = attrML.values.map((v) => v.name);
        await conn.query(
          `DELETE FROM atributo_opcao
           WHERE id_atributo = ?
             AND valor_atributo_opcao NOT IN (${nomes.map(() => "?").join(",")})
             AND id_atributo_opcao NOT IN (
               SELECT id_atributo_opcao FROM produto_atributo_opcao WHERE id_atributo_opcao IS NOT NULL
             )`,
          [idAtributo, ...nomes],
        );
      }

      // number_unit (ex.: UNIT_VOLUME) exige o valor acompanhado de uma unidade específica do ML
      // (ex.: "mL") — vincula o atributo à unidade padrão do ML pelo nome exato, criando-a se ainda
      // não existir, pra evitar divergência de grafia (ex.: "ml" cadastrado à mão vs "mL" do ML).
      if (attrML.value_type === "number_unit" && attrML.default_unit) {
        const idUnidade = await resolverUnidade(conn, null, attrML.default_unit);
        await conn.query(`UPDATE atributo SET id_unidade = ? WHERE id_atributo = ?`, [idUnidade, idAtributo]);
      }
    }

    // Reimportação também desfaz o vínculo de embalagem criado enquanto ela era tratada como
    // atributo de categoria: o dado passou a morar em colunas de `produto`. Sem isso o atributo
    // continuaria aparecendo no cadastro e — pior — o valor gravado nele seguiria sendo lido por
    // buscarAtributosProdutoML, que não filtra por categoria, indo duplicado no payload do anúncio.
    const marcadores = ATRIBUTOS_EMBALAGEM_ML.map(() => "?").join(",");
    await conn.query(
      `DELETE pao FROM produto_atributo_opcao pao
       JOIN atributo a ON a.id_atributo = pao.id_atributo
       WHERE a.codigo_atributo_ml IN (${marcadores})`,
      ATRIBUTOS_EMBALAGEM_ML,
    );
    await conn.query(
      `DELETE ca FROM categoria_atributo ca
       JOIN atributo a ON a.id_atributo = ca.id_atributo
       WHERE ca.id_categoria = ? AND a.codigo_atributo_ml IN (${marcadores})`,
      [id, ...ATRIBUTOS_EMBALAGEM_ML],
    );

    await conn.commit();

    return res.status(200).json({
      message: `${importados} atributo(s) importado(s), ${atualizados} vinculado(s)/atualizado(s).`,
      importados,
      atualizados,
    });
  } catch (error) {
    await conn?.rollback();
    console.error(error);
    const erro = error as ErroController;
    return res.status(erro.status || 500).json({ error: erro.message || "Erro interno", details: erro.details });
  } finally {
    conn?.release();
  }
};

export const cadastrarCategoria = async (req: Request, res: Response) => {
  let conn;
  try {
    const body: {
      categoria: string;
      codigo_categoria_ml?: string | null;
      atributos?: {
        nome_atributo: string;
        id_atributo?: number | null;
        id_unidade?: number | null;
        nome_unidade?: string | null;
        codigo_atributo_ml?: string | null;
        permite_variacao?: boolean;
        variante?: boolean;
        obrigatorio?: boolean;
        opcoes?: { valor: string }[];
      }[];
    } = req.body;

    if (!body.categoria?.trim()) {
      return res.status(400).json({ error: "Categoria exige nome_categoria" });
    }

    conn = await db.getConnection();
    await conn.beginTransaction();

    const catResult = (await conn.query(
      `INSERT INTO categoria (nome_categoria, codigo_categoria_ml) VALUES (?, ?)`,
      [body.categoria.trim(), body.codigo_categoria_ml || null],
    )) as any;
    const idCategoria = Number(catResult.insertId);

    if (body.atributos && body.atributos.length > 0) {
      for (let i = 0; i < body.atributos.length; i++) {
        const attr = body.atributos[i];

        if (!attr.nome_atributo?.trim()) continue;

        const idAtributo = await resolverAtributo(conn, attr);

        await conn.query(
          `INSERT INTO categoria_atributo
             (id_categoria, id_atributo, obrigatorio_categoria_atributo, permite_variacao_categoria_atributo,
              variante_categoria_atributo, ordem_categoria_atributo)
           VALUES (?, ?, ?, ?, ?, ?)`,
          // "variante" só vale onde o ML permite variar: guardado à parte, um valor marcado antes de
          // a regra existir não sobrevive ao próximo salvamento da categoria.
          [idCategoria, idAtributo, attr.obrigatorio ?? false, attr.permite_variacao ?? false,
           (attr.variante ?? false) && (attr.permite_variacao ?? false), i + 1],
        );

        if (attr.opcoes !== undefined) {
          await conn.query(`DELETE FROM atributo_opcao WHERE id_atributo = ?`, [idAtributo]);
          for (const op of attr.opcoes) {
            if (!op.valor?.trim()) continue;
            await conn.query(
              `INSERT INTO atributo_opcao (id_atributo, valor_atributo_opcao) VALUES (?, ?)`,
              [idAtributo, op.valor.trim()],
            );
          }
        }
      }
    }

    await limparAtributosOrfaos(conn);
    await limparUnidadesOrfas(conn);
    await conn.commit();

    return res.status(201).json({ message: "Categoria adicionada com sucesso", idCategoria });
  } catch (error: any) {
    await conn?.rollback();
    console.error(error);
    if (error.errno === 1062) {
      return res.status(409).json({ error: "Já existe uma categoria com esse nome." });
    }
    return res.status(500).json({ error: "Erro interno" });
  } finally {
    conn?.release();
  }
};

export const buscarDependentes = async (req: Request, res: Response) => {
  let conn;
  try {
    const { id } = req.params;
    conn = await db.getConnection();

    const produtos = await conn.query(
      `SELECT id_produto, nome_produto, sku_produto FROM produto WHERE id_categoria = ? ORDER BY nome_produto ASC`,
      [id],
    );

    const atributosOrfaos = await conn.query(
      `SELECT a.id_atributo, a.nome_atributo
       FROM atributo a
       JOIN categoria_atributo ca ON ca.id_atributo = a.id_atributo
       WHERE ca.id_categoria = ?
         AND a.id_atributo NOT IN (
           SELECT id_atributo FROM categoria_atributo WHERE id_categoria != ?
         )
       ORDER BY a.nome_atributo ASC`,
      [id, id],
    );

    return res.status(200).json({ produtos, atributos_orfaos: atributosOrfaos });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "Erro interno" });
  } finally {
    conn?.release();
  }
};

export const editarCategoria = async (req: Request, res: Response) => {
  let conn;
  try {
    const { id } = req.params;
    const body: {
      nome_categoria?: string;
      codigo_categoria_ml?: string | null;
      atributos?: {
        nome_atributo: string;
        id_atributo?: number | null;
        id_unidade?: number | null;
        nome_unidade?: string | null;
        codigo_atributo_ml?: string | null;
        permite_variacao?: boolean;
        variante?: boolean;
        obrigatorio?: boolean;
        opcoes?: { valor: string }[];
      }[];
    } = req.body;

    conn = await db.getConnection();
    await conn.beginTransaction();

    if (body.nome_categoria?.trim()) {
      await conn.query(
        `UPDATE categoria SET nome_categoria = ? WHERE id_categoria = ?`,
        [body.nome_categoria.trim(), id],
      );
    }

    if (body.codigo_categoria_ml !== undefined) {
      await conn.query(
        `UPDATE categoria SET codigo_categoria_ml = ? WHERE id_categoria = ?`,
        [body.codigo_categoria_ml || null, id],
      );
    }

    if (body.atributos !== undefined) {
      await conn.query(`DELETE FROM categoria_atributo WHERE id_categoria = ?`, [id]);

      for (let i = 0; i < body.atributos.length; i++) {
        const attr = body.atributos[i];
        if (!attr.nome_atributo?.trim()) continue;

        const idAtributo = await resolverAtributo(conn, attr);

        await conn.query(
          `INSERT INTO categoria_atributo
             (id_categoria, id_atributo, obrigatorio_categoria_atributo, permite_variacao_categoria_atributo,
              variante_categoria_atributo, ordem_categoria_atributo)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [id, idAtributo, attr.obrigatorio ?? false, attr.permite_variacao ?? false,
           (attr.variante ?? false) && (attr.permite_variacao ?? false), i + 1],
        );

        if (attr.opcoes !== undefined) {
          await conn.query(`DELETE FROM atributo_opcao WHERE id_atributo = ?`, [idAtributo]);
          for (const op of attr.opcoes) {
            if (!op.valor?.trim()) continue;
            await conn.query(
              `INSERT INTO atributo_opcao (id_atributo, valor_atributo_opcao) VALUES (?, ?)`,
              [idAtributo, op.valor.trim()],
            );
          }
        }
      }
    }

    await limparAtributosOrfaos(conn);
    await limparUnidadesOrfas(conn);
    await conn.commit();
    return res.status(200).json({ message: "Categoria atualizada com sucesso" });
  } catch (error: any) {
    await conn?.rollback();
    console.error(error);
    if (error.errno === 1062) {
      return res.status(409).json({ error: "Já existe uma categoria com esse nome." });
    }
    return res.status(500).json({ error: "Erro interno" });
  } finally {
    conn?.release();
  }
};

export const deletarCategoria = async (req: Request, res: Response) => {
  let conn;
  try {
    const { id } = req.params;
    const { id_categoria_destino, migracoes } = req.body as {
      id_categoria_destino?: number;
      migracoes?: { id_produto: number; id_categoria_destino: number; atributos?: { id_atributo: number; valor: string }[] }[];
    };

    conn = await db.getConnection();
    await conn.beginTransaction();

    const produtos = (await conn.query(
      `SELECT id_produto FROM produto WHERE id_categoria = ?`,
      [id],
    )) as any[];

    if (produtos.length > 0) {
      if (migracoes && migracoes.length > 0) {
        for (const m of migracoes) {
          await conn.query(
            `UPDATE produto SET id_categoria = ? WHERE id_produto = ? AND id_categoria = ?`,
            [m.id_categoria_destino, m.id_produto, id],
          );
          if (m.atributos?.length) {
            for (const attr of m.atributos) {
              if (!attr.valor?.trim()) continue;
              await conn.query(
                `INSERT INTO produto_atributo_opcao (id_produto, id_atributo, valor_produto_atributo_opcao)
                 VALUES (?, ?, ?)
                 ON DUPLICATE KEY UPDATE valor_produto_atributo_opcao = VALUES(valor_produto_atributo_opcao)`,
                [m.id_produto, attr.id_atributo, attr.valor.trim()],
              );
            }
          }
        }
      } else if (id_categoria_destino) {
        await conn.query(
          `UPDATE produto SET id_categoria = ? WHERE id_categoria = ?`,
          [id_categoria_destino, id],
        );
      } else {
        await conn.rollback();
        return res.status(400).json({ error: "Informe id_categoria_destino para migrar os produtos." });
      }
    }

    const atributosOrfaos = (await conn.query(
      `SELECT a.id_atributo FROM atributo a
       JOIN categoria_atributo ca ON ca.id_atributo = a.id_atributo
       WHERE ca.id_categoria = ?
         AND a.id_atributo NOT IN (
           SELECT id_atributo FROM categoria_atributo WHERE id_categoria != ?
         )`,
      [id, id],
    )) as { id_atributo: number }[];

    const resultado = (await conn.query(
      `DELETE FROM categoria WHERE id_categoria = ?`,
      [id],
    )) as { affectedRows: number | bigint };

    if (Number(resultado.affectedRows) === 0) {
      await conn.rollback();
      return res.status(404).json({ error: "Categoria não encontrada" });
    }

    if (atributosOrfaos.length > 0) {
      const ids = atributosOrfaos.map((a) => a.id_atributo);
      await conn.query(
        `DELETE FROM produto_atributo_opcao WHERE id_atributo IN (${ids.map(() => "?").join(",")})`,
        ids,
      );
      await conn.query(
        `DELETE FROM atributo WHERE id_atributo IN (${ids.map(() => "?").join(",")})`,
        ids,
      );
    }

    await limparUnidadesOrfas(conn);
    await conn.commit();
    return res.status(200).json({ message: "Categoria deletada com sucesso" });
  } catch (error: any) {
    await conn?.rollback();
    console.error(error);
    return res.status(500).json({ error: "Erro interno" });
  } finally {
    conn?.release();
  }
};

// Resolve o id_atributo a usar pra um item do payload de atributos de categoria (create/edit):
// reaproveita por id_atributo, senão por codigo_atributo_ml (já vinculado a outra categoria),
// senão por nome, senão cria novo — sempre gravando codigo_atributo_ml quando o payload trouxer um
// (é o que a validação de anúncio usa pra considerar o atributo "de fato do ML").
async function resolverAtributo(
  conn: any,
  attr: {
    nome_atributo: string;
    id_atributo?: number | null;
    id_unidade?: number | null;
    nome_unidade?: string | null;
    codigo_atributo_ml?: string | null;
  },
): Promise<number> {
  const idUnidade = await resolverUnidade(conn, attr.id_unidade ?? null, attr.nome_unidade ?? null);

  if (attr.id_atributo) {
    await conn.query(
      `UPDATE atributo SET id_unidade = ?, codigo_atributo_ml = COALESCE(?, codigo_atributo_ml) WHERE id_atributo = ?`,
      [idUnidade, attr.codigo_atributo_ml || null, attr.id_atributo],
    );
    return attr.id_atributo;
  }

  let existing: { id_atributo: number }[] = [];
  if (attr.codigo_atributo_ml) {
    existing = (await conn.query(
      `SELECT id_atributo FROM atributo WHERE codigo_atributo_ml = ?`,
      [attr.codigo_atributo_ml],
    )) as any[];
  }
  if (existing.length === 0) {
    existing = (await conn.query(
      `SELECT id_atributo FROM atributo WHERE nome_atributo = ?`,
      [attr.nome_atributo.trim()],
    )) as any[];
  }

  if (existing.length > 0) {
    const idAtributo = Number(existing[0].id_atributo);
    if (attr.codigo_atributo_ml) {
      await conn.query(
        `UPDATE atributo SET codigo_atributo_ml = ? WHERE id_atributo = ?`,
        [attr.codigo_atributo_ml, idAtributo],
      );
    }
    return idAtributo;
  }

  const attrResult = (await conn.query(
    `INSERT INTO atributo (nome_atributo, id_unidade, codigo_atributo_ml) VALUES (?, ?, ?)`,
    [attr.nome_atributo.trim(), idUnidade, attr.codigo_atributo_ml || null],
  )) as any;
  return Number(attrResult.insertId);
}

async function resolverUnidade(conn: any, idUnidade: number | null, nomeUnidade: string | null): Promise<number | null> {
  if (idUnidade) return idUnidade;
  if (!nomeUnidade?.trim()) return null;
  const existing = (await conn.query(
    `SELECT id_unidade FROM unidade WHERE nome_unidade = ?`,
    [nomeUnidade.trim()],
  )) as any[];
  if (existing.length > 0) return Number(existing[0].id_unidade);
  const result = (await conn.query(
    `INSERT INTO unidade (nome_unidade) VALUES (?)`,
    [nomeUnidade.trim()],
  )) as any;
  return Number(result.insertId);
}

async function limparAtributosOrfaos(conn: any): Promise<void> {
  const orfaos = (await conn.query(
    `SELECT id_atributo FROM atributo
     WHERE id_atributo NOT IN (SELECT id_atributo FROM categoria_atributo)`,
  )) as { id_atributo: number }[];
  if (orfaos.length === 0) return;
  const ids = orfaos.map((a) => a.id_atributo);
  await conn.query(
    `DELETE FROM produto_atributo_opcao WHERE id_atributo IN (${ids.map(() => "?").join(",")})`,
    ids,
  );
  await conn.query(
    `DELETE FROM atributo WHERE id_atributo IN (${ids.map(() => "?").join(",")})`,
    ids,
  );
}

async function limparUnidadesOrfas(conn: any): Promise<void> {
  await conn.query(`
    DELETE FROM unidade
    WHERE id_unidade NOT IN (
      SELECT id_unidade FROM atributo WHERE id_unidade IS NOT NULL
      UNION
      SELECT id_unidade FROM atributo_opcao WHERE id_unidade IS NOT NULL
      UNION
      SELECT id_unidade FROM produto_atributo_opcao WHERE id_unidade IS NOT NULL
    )
  `);
}
