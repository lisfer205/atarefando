import { HashRouter, Routes, Route, Navigate, NavLink } from 'react-router-dom'
import { configurado, supabase, msgErro } from './lib/supabase'
import { BotaoTema } from './lib/tema'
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

async function trocarMeuPin() {
  const pin = prompt('Novo PIN ou senha (mínimo 6 caracteres):')
  if (!pin) return
  if (pin.length < 6) return alert('O PIN precisa ter pelo menos 6 caracteres.')
  if (prompt('Digite o novo PIN de novo para confirmar:') !== pin) return alert('Os dois PINs não conferem. Nada foi alterado.')
  const { error } = await supabase.auth.updateUser({ password: pin })
  alert(error ? msgErro(error) : 'PIN alterado. Use o novo PIN no próximo login.')
}

function Portao() {
  const { sessao, usuario, gestor, sair } = useAuth()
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
          {usuario.nome} · {gestor ? 'Gestor' : 'Líder'}
          <button className="link" onClick={trocarMeuPin}>Meu PIN</button>
          <button className="link" onClick={sair}>Sair</button>
          <BotaoTema />
        </span>
      </header>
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
