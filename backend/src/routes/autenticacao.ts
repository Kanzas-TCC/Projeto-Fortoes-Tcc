import { Router } from "express";
import {
    loginUsuario,
    logout,
    verificaCodigoRecuperacao,
    alterarSenhaUsuario,
    validarSessaoUsuario,
} from "../controllers/autenticacao.js";
import { exigirAutenticacao } from "../middlewares/autenticacao.js";

const route = Router();

//Roteamento para usar o controller e validar código de recuperação de senha
route.post("/verifica-codigo", verificaCodigoRecuperacao);

//Roteamento para usar o controller e recuperar senha
route.post("/alterar-senha", alterarSenhaUsuario);

//Roteamento pra logar e criar token de autenticação
route.post("/login", loginUsuario);

//Rota que valida token atual
route.get("/sessao", exigirAutenticacao, validarSessaoUsuario);

//Rota que limpa a sessão do usuário
route.post("/logout", exigirAutenticacao, logout);


export default route;
