import { Router } from "express";
import { buscaTodosAtributos, buscaTodasUnidades } from "../controllers/atributos.js";
import { exigirAutenticacao } from "../middlewares/autenticacao.js";

const route = Router();

route.get("/", exigirAutenticacao, buscaTodosAtributos);
route.get("/unidades", exigirAutenticacao, buscaTodasUnidades);

export default route;
