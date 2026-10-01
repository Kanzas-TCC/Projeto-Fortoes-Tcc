import { Router } from "express";
import { listarEventos, receberEvento } from "../controllers/integracoesMercadoLivre.js";
import { exigirAutenticacao } from "../middlewares/autenticacao.js";

const route = Router();

// Callback pública do Mercado Livre (#43) — sem exigirAutenticacao, igual à /api/anuncios/callback
// do OAuth: quem chama é o servidor do ML, não o navegador autenticado do usuário.
route.post("/eventos", receberEvento);
route.get("/eventos", exigirAutenticacao, listarEventos);

export default route;
