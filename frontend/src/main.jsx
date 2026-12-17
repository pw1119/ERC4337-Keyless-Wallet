import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import { AuthProvider } from './contexts/AuthContext'
import { BlockchainProvider } from './contexts/BlockchainContext'
import { Toaster } from 'react-hot-toast'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <BlockchainProvider>
          <App />
          <Toaster position="top-right" toastOptions={{ style: { background: '#0C1229', color: '#F8FAFC', border: '1px solid rgba(255,255,255,0.08)' } }} />
        </BlockchainProvider>
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>
)
