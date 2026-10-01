import { Router } from "express";
import { buscar, listar, sincronizar } from "../controllers/vendas.js";
import { exigirAutenticacao } from "../middlewares/autenticacao.js";
import { exigirMercadoLivreSeJaIntegrado } from "../middlewares/mercadoLivre.js";

// Vendas são pedidos do Mercado Livre: mesma regra do Financeiro, de onde a tela as consulta.
const exigirML = [exigirAutenticacao, exigirMercadoLivreSeJaIntegrado];

const route = Router();

route.get("/", exigirML, listar);
route.post("/sincronizar-ml", exigirML, sincronizar);
route.get("/:id", exigirML, buscar);

export default route;
