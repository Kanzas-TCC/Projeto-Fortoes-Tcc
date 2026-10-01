import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { BrowserRouter } from "react-router";
import { AuthProvider } from './Context/AuthContext.tsx';
import { ThemeProvider } from './Context/ThemeContext.tsx';
import { iniciarDemoPrimeiroAcesso } from './demo/primeiroAcesso.ts';

// Precisa rodar antes do React montar: o AuthProvider já checa a sessão no primeiro render.
iniciarDemoPrimeiroAcesso();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  </StrictMode>,
)
