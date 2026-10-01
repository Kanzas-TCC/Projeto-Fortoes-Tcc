import { Routes, Route, Navigate } from "react-router-dom";
import { Toaster } from "react-hot-toast";

import Sidebar from "./components/Sidebar/Sidebar";
import Header from "./components/Header";

import Login from "./pages/Login/Login";
import RecoverPassword from "./pages/Login/RecoverPassword";
import EditPassword from "./pages/Login/EditPassword";
import Home from "./pages/Home/Home";

import Products from "./pages/Products/Products";
import EditProducts from "./pages/Products/EditProducts";
import ViewProduct from "./pages/Products/ViewProduct";
import CreateProductsManual from "./pages/Products/CreateProducts/CreateProductsManual";
import CreateProductsXML from "./pages/Products/CreateProducts/CreateProductsXML";

import Categories from "./pages/Categories/Categories";
import CreateCategorie from "./pages/Categories/CreateCategorie";
import EditCategorie from "./pages/Categories/EditCategorie";

import Ads from "./pages/Ads/Ads";
import AdsCreate from "./pages/Ads/AdsCreate";
import AdsEdit from "./pages/Ads/AdsEdit";
import SizeCharts from "./pages/Ads/SizeCharts";

import Finances from "./pages/Finances/Finances";
import PurchaseDetail from "./pages/Finances/PurchaseDetail";
import SaleDetail from "./pages/Finances/SaleDetail";

import Families from "./pages/Families/Families";
import CreateFamilie from "./pages/Families/CreateFamilie";
import EditFamilie from "./pages/Families/EditFamilie";

import Config from "./pages/Config/Config";
import { useAuthContext } from "./Context/AuthContext";
import { SidebarProvider, useSidebar } from "./Context/SidebarContext";
import { DemoModeProvider } from "./Context/DemoModeContext";
import { ProtectedRoute } from "./middleware/middleware";
import { ProductProvider } from "./Context/ProductContext";
import { FamiliesProvider } from "./Context/FamiliesContext";
import { CategoriesProvider } from "./Context/CategoriesContext";
import { AnuncioProvider } from "./Context/AdsContext";
import { MercadoLivreProvider } from "./Context/MercadoLivreContext";
import {
  AvisoMercadoLivreDesconectado,
  RotaExigeMercadoLivre,
  RotaExigeMercadoLivreComAcervo,
} from "./components/MercadoLivreDesconectado";
import { UnsavedChangesProvider } from "./Context/UnsavedChangesContext";

function AuthenticatedApp() {
  return (
    <ProductProvider>
      <FamiliesProvider>
        <CategoriesProvider>
          <AnuncioProvider>
            <MercadoLivreProvider>
              <AuthenticatedLayout />
            </MercadoLivreProvider>
          </AnuncioProvider>
        </CategoriesProvider>
      </FamiliesProvider>
    </ProductProvider>
  );
}

function AuthenticatedLayout() {
  const { alterarSenha } = useAuthContext();
  const { isPinned } = useSidebar();

  return (
    <UnsavedChangesProvider>
    <div className="bg-background text-foreground flex h-screen overflow-hidden">
      <Sidebar />
      <main
        className={`flex-1 flex flex-col overflow-hidden [transition:margin-left_0.45s_cubic-bezier(0.4,0,0.2,1)] ${
          isPinned ? "md:ml-[265px]" : "md:ml-[72px]"
        }`}
      >
        <Header />
        <AvisoMercadoLivreDesconectado />
        <div className="flex-1 overflow-y-auto pb-14 md:pb-0">
          <Routes>
            <Route element={<ProtectedRoute session={true} />}>
              <Route path="/" element={<Home />} />

              <Route path="/produtos" element={<Products />} />
              <Route path="/produtos/view/:id" element={<ViewProduct />} />
              <Route path="/produtos/criar/manual" element={<CreateProductsManual />} />
              <Route path="/produtos/criar/xml" element={<CreateProductsXML />} />
              <Route path="/produtos/editar" element={<EditProducts />} />

              <Route path="/categorias" element={<Categories />} />
              <Route path="/categorias/criar" element={<CreateCategorie />} />
              <Route path="/categorias/editar/:id" element={<EditCategorie />} />

              {/* Criar e editar anúncio exigem a conta conectada em qualquer situação: publicar
                  passa por OAuth, tendo acervo ou não. */}
              <Route element={<RotaExigeMercadoLivre />}>
                <Route path="/anuncios/criar" element={<AdsCreate />} />
                <Route path="/anuncios/editar/:id" element={<AdsEdit />} />
                <Route path="/anuncios/tabelas-medidas" element={<SizeCharts />} />
              </Route>

              {/* Anúncios e Financeiro mostram o acervo trazido do ML. Só fecham para quem já
                  integrou e perdeu a conexão; numa instalação nova abrem vazias, como antes. */}
              <Route element={<RotaExigeMercadoLivreComAcervo />}>
                <Route path="/anuncios" element={<Ads />} />

                <Route path="/financeiro" element={<Finances />} />
                <Route path="/financeiro/compras/:id" element={<PurchaseDetail />} />
                <Route path="/financeiro/vendas/:id" element={<SaleDetail />} />
              </Route>

              <Route path="/familias" element={<Families />} />
              <Route path="/familias/criar" element={<CreateFamilie />} />
              <Route path="/familias/editar/:id" element={<EditFamilie />} />

              <Route path="/configuracoes" element={<Config />} />
            </Route>

            <Route
              path="/alterar-senha"
              element={alterarSenha ? <EditPassword /> : <Navigate to="/" replace />}
            />

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </main>
    </div>
    </UnsavedChangesProvider>
  );
}

function AppLayout() {
  const { session, alterarSenha } = useAuthContext();

  if (session === null) {
    return (
      <div className="bg-background text-foreground flex h-screen items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  if (!session) {
    return (
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/recuperar-senha" element={<RecoverPassword />} />
        <Route
          path="/alterar-senha"
          element={alterarSenha ? <EditPassword /> : <Navigate to="/login" replace />}
        />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  // session === true: monta providers e layout autenticado
  return <AuthenticatedApp />;
}

function App() {
  return (
    <DemoModeProvider>
      <SidebarProvider>
        <AppLayout />
        <Toaster />
      </SidebarProvider>
    </DemoModeProvider>
  );
}

export default App;
