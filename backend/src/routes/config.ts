import { Router } from "express";
import {
    desconectarML,
    listarConfiguracoes,
    listarCredenciaisML,
    atualizarCredenciaisML,
    atualizarModoHomologacaoML,
    alterarSenha,
    apagarDadosML,
} from "../controllers/config.js";
import { exigirAutenticacao } from "../middlewares/autenticacao.js";

const route = Router();

route.get("/", exigirAutenticacao, listarConfiguracoes);
route.put("/senha", exigirAutenticacao, alterarSenha);
route.delete("/mercado-livre/desconectar", exigirAutenticacao, desconectarML);
// Destrutivo: apaga anúncios, vendas e auditoria vindos do ML. Cobra a senha do admin no corpo.
route.post("/mercado-livre/apagar-dados", exigirAutenticacao, apagarDadosML);
route.get("/mercado-livre/credenciais", exigirAutenticacao, listarCredenciaisML);
route.put("/mercado-livre/credenciais", exigirAutenticacao, atualizarCredenciaisML);
route.put("/mercado-livre/homologacao", exigirAutenticacao, atualizarModoHomologacaoML);

export default route;
