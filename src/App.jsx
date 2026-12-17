import { useState } from 'react'
import { HashRouter, Routes, Route, Navigate, NavLink } from 'react-router-dom'
import { Bug, Settings } from 'lucide-react'
import { configurado } from './lib/supabase'
import Configuracoes, { VERSAO } from './components/Configuracoes'
import EnviarFeedback from './components/EnviarFeedback'
import { BotaoIcone } from './components/ui'
import { AuthProvider, useAuth } from './lib/auth'
import Login from './pages/Login'
import Obras from './pages/Obras'
import Obra from './pages/Obra'
import Colaboradores from './pages/Colaboradores'
import Usuarios from './pages/Usuarios'
import Permissoes from './pages/Permissoes'
import Lancar from './pages/Lancar'
import Aprovacao from './pages/Aprovacao'
import Relatorio from './pages/Relatorio'
import Feedbacks from './pages/Feedbacks'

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
      <div className="mudou" role="alert">
        <b>O Atarefando mudou de endereço.</b> O que for lançado aqui não aparece no novo.{' '}
        <a href="https://lisfer205.github.io/installation-systems/#/atarefando">Abrir o novo</a>, com o mesmo usuário e senha.
      </div>
      <HashRouter>
        <Portao />
      </HashRouter>
      <span className="versao-app" title={`Versão ${VERSAO}`}>v{VERSAO.split(' ')[0]}</span>
    </AuthProvider>
  )
}

// Telas do menu e a permissão que mostra cada uma
const TELAS = [
  { caminho: '/lancar', nome: 'Lançar', elemento: <Lancar />, ver: p => p('tela_lancar') },
  { caminho: '/aprovacao', nome: 'Aprovação', elemento: <Aprovacao />, ver: (p, cargo) => cargo !== 'membro' },
  { caminho: '/relatorio', nome: 'Relatório', elemento: <Relatorio />, ver: p => p('tela_relatorio') },
  { caminho: '/obras', nome: 'Obras', elemento: <Obras />, ver: p => ['tela_obras', 'cad_obras', 'cad_locais', 'cad_precos', 'cad_valor_funcao'].some(p) },
  { caminho: '/colaboradores', nome: 'Colaboradores', elemento: <Colaboradores />, ver: p => p('cad_colaboradores') || p('cad_funcoes') },
  { caminho: '/usuarios', nome: 'Usuários', elemento: <Usuarios />, ver: p => p('usuarios') },
  { caminho: '/permissoes', nome: 'Permissões', elemento: <Permissoes />, ver: p => p('permissoes') },
  { caminho: '/feedbacks', nome: 'Feedbacks', elemento: <Feedbacks />, ver: p => p('tela_feedbacks') },
]

function Portao() {
  const { sessao, usuario, cargo, pode, sair } = useAuth()
  const [janela, setJanela] = useState(null)   // 'config' | 'feedback'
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
  const telas = TELAS.filter(t => t.ver(pode, cargo))
  return (
    <>
      <header className="topo">
        <span className="marca">A<b>tarefando</b></span>
        <nav>
          {telas.map(t => <NavLink key={t.caminho} to={t.caminho}>{t.nome}</NavLink>)}
        </nav>
        <span className="quem">
          <span className="quem-nome">{usuario.nome.split(' ')[0]}</span>
          <BotaoIcone icone={Bug} titulo="Relatar um problema ou mandar uma ideia" aoClicar={() => setJanela('feedback')} tamanho={20} />
          <BotaoIcone icone={Settings} titulo="Configurações" aoClicar={() => setJanela('config')} tamanho={20} />
        </span>
      </header>
      {janela === 'config' && <Configuracoes aoFechar={() => setJanela(null)} />}
      {janela === 'feedback' && <EnviarFeedback aoFechar={() => setJanela(null)} />}
      <main>
        <Routes>
          {telas.map(t => <Route key={t.caminho} path={t.caminho} element={t.elemento} />)}
          {telas.some(t => t.caminho === '/obras') && <Route path="/obras/:id/*" element={<Obra />} />}
          <Route path="*" element={telas.length
            ? <Navigate to={telas[0].caminho} replace />
            : <div className="cartao">Seu perfil ainda não tem nenhuma tela liberada. Fale com o gestor.</div>} />
        </Routes>
      </main>
    </>
  )
}
