import { useEffect, useState } from 'react'
import { supabase, msgErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { dataHora } from '../lib/lancamento'
import { ArquivoEscolhido, EnviarArquivo, Janela } from './ui'
import { reduzirImagem } from './EnviarFeedback'

export const ASSUNTOS = ['Tarefas e preços', 'Locais (torre, pavimento, apto)', 'Valor por função', 'Outro']
export const SITUACOES_SUGESTAO = { pendente: 'Pendente', aceita: 'Aceita', recusada: 'Recusada' }

// Ajuste na base da obra (texto e print) e, na outra aba, as sugestões que a pessoa já mandou
export function SugerirAjuste({ obra, aoFechar }) {
  const { usuario } = useAuth()
  const [aba, setAba] = useState('nova')
  const [assunto, setAssunto] = useState(ASSUNTOS[0])
  const [texto, setTexto] = useState('')
  const [foto, setFoto] = useState(null)        // { arquivo, url }
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState('')
  const [enviado, setEnviado] = useState(false)

  useEffect(() => () => foto?.url && URL.revokeObjectURL(foto.url), [foto])

  async function enviar(e) {
    e.preventDefault()
    if (!texto.trim()) return setErro('Descreva o ajuste.')
    setEnviando(true); setErro('')
    let anexo = null
    if (foto) {
      const blob = await reduzirImagem(foto.arquivo).catch(() => foto.arquivo)
      anexo = `${usuario.id}/sugestao-${Date.now()}.jpg`
      const { error } = await supabase.storage.from('feedback').upload(anexo, blob, { contentType: 'image/jpeg' })
      if (error) { setEnviando(false); return setErro(`Não consegui enviar a imagem: ${msgErro(error)}`) }
    }
    const { error } = await supabase.rpc('sugerir_ajuste', { p_obra: obra.id, p_assunto: assunto, p_texto: texto.trim(), p_anexo: anexo })
    setEnviando(false)
    if (error) return setErro(msgErro(error))
    setEnviado(true)
  }

  return (
    <Janela titulo={`Sugerir ajuste · ${obra.sigla || obra.nome}`} aoFechar={aoFechar} largura={500}>
      <div className="segmentos" style={{ marginBottom: '.8rem' }}>
        <button type="button" className={aba === 'nova' ? 'ligado' : ''} onClick={() => setAba('nova')}>Sugerir</button>
        <button type="button" className={aba === 'minhas' ? 'ligado' : ''} onClick={() => setAba('minhas')}>Minhas sugestões</button>
      </div>
      {aba === 'minhas' ? <MinhasSugestoes /> : enviado ? (
        <div className="ok">
          <p>Sugestão enviada para o gestor. Você acompanha a resposta em <b>Minhas sugestões</b>.</p>
          <button type="button" className="secundario" onClick={aoFechar}>Fechar</button>
        </div>
      ) : (
        <form onSubmit={enviar}>
          <p className="pequeno sutil">Preço errado, tarefa ou apto faltando, nome trocado… O gestor confere e ajusta.</p>
          <label>Assunto
            <select value={assunto} onChange={e => setAssunto(e.target.value)}>
              {ASSUNTOS.map(a => <option key={a}>{a}</option>)}
            </select>
          </label>
          <label>O que precisa mudar?
            <textarea rows="4" value={texto} onChange={e => setTexto(e.target.value)} autoFocus
              placeholder="Ex.: a tarefa Enfiação do apto está R$ 100, mas no orçamento é R$ 120" />
          </label>
          <p className="pequeno sutil">Print ou foto (opcional)</p>
          {foto ? (
            <div className="anexo-previa">
              <img src={foto.url} alt="Anexo" />
              <ArquivoEscolhido nome={foto.arquivo.name} aoTirar={() => setFoto(null)} />
            </div>
          ) : (
            <EnviarArquivo aceitar="image/*" texto="Toque para tirar foto ou escolher um print" dica="Imagem (JPG ou PNG)"
              aoEscolher={arq => arq.type.startsWith('image/') ? setFoto({ arquivo: arq, url: URL.createObjectURL(arq) }) : setErro('Escolha uma imagem.')} />
          )}
          {erro && <p className="erro">{erro}</p>}
          <button disabled={enviando} className="grande">{enviando ? 'Enviando…' : 'Enviar sugestão'}</button>
        </form>
      )}
    </Janela>
  )
}

// As sugestões que a pessoa mandou (de lançamento e de base), com a resposta
export function MinhasSugestoes() {
  const { usuario } = useAuth()
  const [lista, setLista] = useState(null)
  useEffect(() => {
    supabase.from('sugestoes_detalhe').select('*').eq('criado_por', usuario.id).order('criado_em', { ascending: false }).limit(40)
      .then(({ data }) => setLista(data ?? []))
  }, [usuario.id])
  if (!lista) return <p>Carregando…</p>
  if (!lista.length) return <p className="sutil">Você ainda não mandou sugestões.</p>
  return (
    <div className="lista-feedback">
      {lista.map(s => (
        <div key={s.id} className="cartao">
          <div className="lanc-topo">
            <span className="pequeno">{s.tipo === 'lancamento' ? `Correção do lançamento #${s.lancamento_id}` : s.assunto} · {s.obra_sigla || s.obra_nome} · {dataHora(s.criado_em)}</span>
            <span className={`status sug-${s.status}`}>{SITUACOES_SUGESTAO[s.status]}</span>
          </div>
          {s.resumo?.length > 0 && <ul className="mudancas">{s.resumo.map((m, i) => <li key={i}>{m}</li>)}</ul>}
          {s.texto && <p>{s.texto}</p>}
          {s.resposta && <p className="resposta"><b>Resposta{s.decidido_por_nome ? ` de ${s.decidido_por_nome.split(' ')[0]}` : ''}:</b> {s.resposta}</p>}
        </div>
      ))}
    </div>
  )
}
