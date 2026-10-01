import { Router } from "express";
import { aplicarCustos, compraDetalhe, compras, custos, lucro, resumo, vendas } from "../controllers/financeiro.js";
import { exigirAutenticacao } from "../middlewares/autenticacao.js";
import { exigirMercadoLivreSeJaIntegrado } from "../middlewares/mercadoLivre.js";

// O Financeiro é, em boa parte, leitura de vendas do Mercado Livre: desconectado depois de já ter
// integrado, os números na tela seriam de uma conta que o sistema não alcança mais, então a rota
// nem responde. Antes da primeira conexão continua liberado — ver middlewares/mercadoLivre.ts.
const exigirML = [exigirAutenticacao, exigirMercadoLivreSeJaIntegrado];

const route = Router();

route.get("/resumo", exigirML, resumo);
route.get("/vendas", exigirML, vendas);
route.get("/lucro", exigirML, lucro);
route.get("/custos", exigirML, custos);
route.post("/custos/aplicar", exigirML, aplicarCustos);
route.get("/compras", exigirML, compras);
route.get("/compras/:id", exigirML, compraDetalhe);

export default route;
