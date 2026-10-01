import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import routerProdutos from "./routes/produtos.js";
import routerFamilias from "./routes/familias.js";
import routerCategorias from "./routes/categorias.js";
import routerAtributos from "./routes/atributos.js";
import routerAnuncios from "./routes/anuncios.js";
import routerVendas from "./routes/vendas.js";
import routerFinancas from "./routes/financeiro.js";
import routerConfiguracoes from "./routes/config.js";
import routerAutenticacao from "./routes/autenticacao.js";
import routerIntegracoesMercadoLivre from "./routes/integracoesMercadoLivre.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

// Origens aceitas pelo CORS: a URL do frontend configurada no .env, mais a
// variante localhost/127.0.0.1 equivalente — o navegador trata as duas como
// origens diferentes, e cada um acessa de um jeito.
const origensPermitidas = () => {
  const frontendUrl = process.env.FRONTEND_URL || "http://127.0.0.1:5173";
  const origens = new Set<string>();

  try {
    const url = new URL(frontendUrl);
    origens.add(url.origin);

    if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
      const alternativo = url.hostname === "localhost" ? "127.0.0.1" : "localhost";
      origens.add(`${url.protocol}//${alternativo}${url.port ? `:${url.port}` : ""}`);
    }
  } catch {
    console.warn(`FRONTEND_URL invalida ("${frontendUrl}"), CORS usando o padrao local`);
    origens.add("http://127.0.0.1:5173").add("http://localhost:5173");
  }

  return [...origens];
};

const createApp = () => {
  const app = express();

  // Middlewares
  app.use(
    cors({
      origin: origensPermitidas(),
      credentials: true,
    }),
  ); // Permite acesso do React

  app.use(cookieParser());

  app.use(express.json()); // Body parser para JSON

  // Arquivos de upload servidos publicamente (imagens de anúncios cadastrados localmente)
  app.use("/uploads", express.static(join(__dirname, "../uploads")));

  // API Routes
  app.use("/api/autenticacao", routerAutenticacao);
  app.use("/api/produtos", routerProdutos);
  app.use("/api/categorias", routerCategorias);
  app.use("/api/atributos", routerAtributos);
  app.use("/api/familias", routerFamilias);
  app.use("/api/anuncios", routerAnuncios);
  app.use("/api/vendas", routerVendas);
  app.use("/api/financeiro", routerFinancas);
  app.use("/api/configuracoes", routerConfiguracoes);
  app.use("/api/integracoes/mercado-livre", routerIntegracoesMercadoLivre);

  // Status Check
  app.get("/api/status", (req, res) => {
    res.json({ status: "ok", message: "Modamym API is running" });
  });

  return app;
};

export default createApp;
