import { useState } from 'react'
import { HashRouter, Routes, Route, Navigate, NavLink } from 'react-router-dom'
import { Settings } from 'lucide-react'
import { configurado } from './lib/supabase'
import Configuracoes from './components/Configuracoes'
import { BotaoIcone } from './components/ui'
import { AuthProvider, useAuth } from './lib/auth'
import Login from './pages/Login'
import Obras from './pages/Obras'
import Obra from './pages/Obra'
import Colaboradores from './pages/Colaboradores'
import Usuarios from './pages/Usuarios'
import Lancar from './pages/Lancar'
import Aprovacao from './pages/Aprovacao'
import Relatorio from './pages/Relatorio'

export default function App() {
  if (!configurado) {
    return (
      <div className="centro">
        <div className="cartao">
          <h1>Atarefando</h1>
          <p>Falta configurar o Supabase: crie o arquivo <code>.env.local</code> a partir do <code>.env.example</code>.</p>
        </div>
      </div>
    )
  }
  return (
    <AuthProvider>
      <HashRouter>
        <Portao />
      </HashRouter>
    </AuthProvider>
  )
}

function Portao() {
  const { sessao, usuario, gestor, sair } = useAuth()
  const [config, setConfig] = useState(false)
  if (sessao === undefined || (sessao && !usuario)) return <div className="centro">Carregando…</div>
  if (!sessao) return <Login />
  if (usuario.semCadastro || !usuario.ativo) {
    return (
      <div className="centro">
        <div className="cartao">
          <h2>Acesso pendente</h2>
          <p>Seu login existe, mas ainda não foi liberado por um gestor.</p>
          <button onClick={sair}>Sair</button>
        </div>
      </div>
    )
  }
  return (
    <>
      <header className="topo">
        <span className="marca">A<b>tarefando</b></span>
        <nav>
          <NavLink to="/lancar">Lançar</NavLink>
          {gestor && <NavLink to="/aprovacao">Aprovação</NavLink>}
          {gestor && <NavLink to="/relatorio">Relatório</NavLink>}
          <NavLink to="/obras">Obras</NavLink>
          {gestor && <NavLink to="/colaboradores">Colaboradores</NavLink>}
          {gestor && <NavLink to="/usuarios">Usuários</NavLink>}
        </nav>
        <span className="quem">
          <span className="quem-nome">{usuario.nome.split(' ')[0]}</span>
          <BotaoIcone icone={Settings} titulo="Configurações" aoClicar={() => setConfig(true)} tamanho={20} />
        </span>
      </header>
      {config && <Configuracoes aoFechar={() => setConfig(false)} />}
      <main>
        <Routes>
          <Route path="/lancar" element={<Lancar />} />
          {gestor && <Route path="/aprovacao" element={<Aprovacao />} />}
          {gestor && <Route path="/relatorio" element={<Relatorio />} />}
          <Route path="/obras" element={<Obras />} />
          <Route path="/obras/:id/*" element={<Obra />} />
          {gestor && <Route path="/colaboradores" element={<Colaboradores />} />}
          {gestor && <Route path="/usuarios" element={<Usuarios />} />}
          <Route path="*" element={<Navigate to={gestor ? '/aprovacao' : '/lancar'} replace />} />
        </Routes>
      </main>
    </>
  )
}
