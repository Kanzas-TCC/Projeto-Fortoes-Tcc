import { Request, Response } from "express";
import { db } from "../utils/banco.js";

export const buscaTodosAtributos = async (req: Request, res: Response) => {
  try {
    const atributos = await db.query(
      `SELECT a.id_atributo, a.nome_atributo, a.codigo_atributo_ml, a.id_unidade, u.nome_unidade
       FROM atributo a
       LEFT JOIN unidade u ON u.id_unidade = a.id_unidade
       ORDER BY a.nome_atributo ASC`,
    ) as any[];
    const opcoes = await db.query(
      `SELECT id_atributo, id_atributo_opcao, valor_atributo_opcao FROM atributo_opcao ORDER BY id_atributo, valor_atributo_opcao ASC`,
    ) as any[];
    const opcoesPorAtributo = new Map<number, { id_atributo_opcao: number; valor_atributo_opcao: string }[]>();
    for (const op of opcoes) {
      const id = Number(op.id_atributo);
      if (!opcoesPorAtributo.has(id)) opcoesPorAtributo.set(id, []);
      opcoesPorAtributo.get(id)!.push({ id_atributo_opcao: op.id_atributo_opcao, valor_atributo_opcao: op.valor_atributo_opcao });
    }
    const result = atributos.map((a: any) => ({ ...a, opcoes: opcoesPorAtributo.get(Number(a.id_atributo)) ?? [] }));
    return res.status(200).json({ atributos: result });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "Erro interno" });
  }
};

export const buscaTodasUnidades = async (req: Request, res: Response) => {
  try {
    const rows = await db.query(
      `SELECT id_unidade, nome_unidade FROM unidade ORDER BY nome_unidade ASC`,
    );
    return res.status(200).json({ unidades: rows });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "Erro interno" });
  }
};
