import { NextFunction, Request, Response } from "express";
import { validarTokenAutenticacao } from "../services/autenticacao.js";

// Único ponto que responde "sua sessão não vale mais". O corpo carrega `codigo` para o frontend
// distinguir esse 401 dos outros que a API também usa por motivos legítimos — "Senha atual
// incorreta" em PUT /configuracoes/senha, por exemplo, é 401 e não pode derrubar a sessão de
// quem só errou a digitação.
export const CODIGO_SESSAO_INVALIDA = "SESSAO_INVALIDA";

export const exigirAutenticacao = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    await validarTokenAutenticacao(req.cookies.token);
    next();
  } catch {
    // A mensagem é sempre a mesma: as do jsonwebtoken ("invalid signature", "jwt expired",
    // "jwt malformed") descrevem o formato do token, não ajudam quem está usando o sistema e
    // apareciam cruas num toast na tela.
    return res.status(401).json({
      error: "Sua sessão expirou. Faça login novamente.",
      codigo: CODIGO_SESSAO_INVALIDA,
    });
  }
};
