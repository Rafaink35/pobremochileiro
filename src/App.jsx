import { useEffect, useState } from 'react';
import { Sidebar, MobileHeader, BottomNav } from './components/Navigation.jsx';
import { Brand } from './components/Brand.jsx';
import { Toast } from './components/Toast.jsx';
import { Home } from './screens/Home.jsx';
import { Explore } from './screens/Explore.jsx';
import { Detail } from './screens/Detail.jsx';
import { Planner } from './screens/Planner.jsx';
import { Community } from './screens/Community.jsx';
import { Saved } from './screens/Saved.jsx';
import { Transport } from './screens/Transport.jsx';
import { Stays } from './screens/Stays.jsx';
import { Discover } from './screens/Discover.jsx';
import { Profile } from './screens/Profile.jsx';
import { useSession } from './hooks/useSession.js';
import { useProfile } from './hooks/useProfile.js';
import { DataSources } from './screens/DataSources.jsx';
import { destinations } from './data/destinations.js';
import { useLocalStorage } from './hooks/useLocalStorage.js';
import { addAttractionItem, addPlaceItem, attractionInPlan, placeInPlan } from './services/planner/places.js';
import { activePlanName } from './services/planner/plans.js';
import { supabase } from './api/supabase.js';
import { consumeAuthHash } from './api/authLink.js';

const SCREENS = ['Início', 'Explorar', 'Detalhe', 'Planejador', 'Comunidade', 'Salvos'];

// Mapeia tela <-> hash da URL, para permitir voltar/avançar no navegador e
// compartilhar um link direto para uma tela (sem backend, só roteamento local).
const SCREEN_TO_HASH = {
  Início: 'inicio',
  Explorar: 'explorar',
  Detalhe: 'detalhe',
  Planejador: 'planejador',
  Comunidade: 'comunidade',
  Salvos: 'salvos',
  Transporte: 'transporte',
  Hospedagem: 'hospedagem',
  Descubra: 'descubra',
  Perfil: 'perfil',
  Fontes: 'fontes',
};
const HASH_TO_SCREEN = Object.fromEntries(Object.entries(SCREEN_TO_HASH).map(([k, v]) => [v, k]));

function screenFromHash() {
  const raw = window.location.hash.replace('#', '').split('-')[0];
  return HASH_TO_SCREEN[raw] || 'Início';
}

function destinationIdFromHash() {
  const raw = window.location.hash.replace('#', '');
  const [, id] = raw.split('-');
  return id ? Number(id) : null;
}

const EMPTY_DRAFT = { tripName: '', origin: '', days: '3', budget: '' };

export default function App() {
  const [screen, setScreen] = useState(screenFromHash);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('Todos');
  const [saved, setSaved] = useLocalStorage('pobre-mochileiro:saved', []);
  const [selectedId, setSelectedId] = useState(() => destinationIdFromHash() ?? destinations[0].id);
  const [draft, setDraft] = useLocalStorage('pobre-mochileiro:planner-draft', EMPTY_DRAFT);
  const session = useSession();
  const profileApi = useProfile(session);
  const [menuOpen, setMenuOpen] = useState(false);
  const [toast, setToast] = useState('');

  const selected = destinations.find((d) => d.id === selectedId) || destinations[0];

  // Login pelo link do e-mail: o Supabase volta com os tokens no hash da URL.
  useEffect(() => {
    if (supabase) consumeAuthHash(supabase, window.location.hash, { notify });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sincroniza com o botão voltar/avançar do navegador.
  useEffect(() => {
    const onHashChange = () => {
      setScreen(screenFromHash());
      const id = destinationIdFromHash();
      if (id) setSelectedId(id);
      setMenuOpen(false);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Título da aba reflete a tela atual — ajuda navegação/acessibilidade.
  useEffect(() => {
    document.title =
      screen === 'Início' ? 'Pobre Mochileiro — Mais mundo. Menos boletos.' : `Pobre Mochileiro — ${screen}`;
  }, [screen]);

  const go = (nextScreen, destinationId) => {
    setScreen(nextScreen);
    setMenuOpen(false);
    const hash = SCREEN_TO_HASH[nextScreen] || 'inicio';
    window.location.hash = destinationId ? `${hash}-${destinationId}` : hash;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const notify = (text) => {
    setToast(text);
    setTimeout(() => setToast(''), 2400);
  };

  const toggleSave = (id) =>
    setSaved((old) => (old.includes(id) ? old.filter((x) => x !== id) : [...old, id]));

  const openDestination = (destination) => {
    setSelectedId(destination.id);
    go('Detalhe', destination.id);
  };

  const planTrip = (destination) => {
    setDraft((old) => ({ ...old, tripName: destination.name }));
    go('Planejador');
  };

  // Atração do OpenStreetMap → item de Passeios sem preço (nome, fonte, identificador do objeto e página informativa dele).
  const addAttraction = (a) => {
    const r = addAttractionItem(draft, a);
    if (r.added) {
      setDraft((old) => addAttractionItem(old, a).draft);
      notify(`Adicionado em Passeios do ${activePlanName(draft)}.`);
    } else notify(r.reason === 'duplicate' ? 'Essa atração já está no plano.' : 'Esta atração não tem uma página de origem válida para guardar.');
  };

  // Lugar da Wikipédia → item de Passeios sem preço (título, fonte e link informativo). Não duplica o mesmo artigo.
  const addPlace = (place) => {
    const r = addPlaceItem(draft, place);
    if (r.added) {
      setDraft((old) => addPlaceItem(old, place).draft);
      notify(`Adicionado em Passeios do ${activePlanName(draft)}.`);
    } else notify(r.reason === 'duplicate' ? 'Esse lugar já está no plano.' : 'Este lugar não tem um link seguro para guardar.');
  };

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Pular para o conteúdo
      </a>

      <Sidebar screen={screen} onNavigate={go} />
      <MobileHeader screen={screen} menuOpen={menuOpen} onToggleMenu={() => setMenuOpen((o) => !o)} onNavigate={go} />

      <main className="main-content" id="main-content">
        <div className="topbar">
          <div>
            <span className="topbar-kicker">SEU GUIA DE VIAGEM POSSÍVEL</span>
            <p>
              O mundo é grande. Seu orçamento tem limites. <b>Vamos nessa.</b>
            </p>
          </div>
          <button
            className="profile-chip"
            onClick={() => go('Perfil')}
          >
            <span aria-hidden="true">✳</span> {profileApi.profile ? `@${profileApi.profile.username}` : session ? 'Criar perfil' : 'Entrar'}
          </button>
        </div>

        {screen === 'Início' && (
          <Home
            onNavigate={go}
            onSelectCategory={(c) => {
              setCategory(c);
              go('Explorar');
            }}
            onOpenDestination={openDestination}
            saved={saved}
            onToggleSave={toggleSave}
          />
        )}

        {screen === 'Explorar' && (
          <Explore
            query={query}
            setQuery={setQuery}
            category={category}
            setCategory={setCategory}
            saved={saved}
            onOpenDestination={openDestination}
            onToggleSave={toggleSave}
            onPlanPlace={planTrip}
            onAddPlace={addPlace}
            placeInPlan={(p) => placeInPlan(draft, p)}
            onAddAttraction={addAttraction}
            attractionInPlan={(a) => attractionInPlan(draft, a)}
          />
        )}

        {screen === 'Detalhe' && (
          <Detail
            destination={selected}
            isSaved={saved.includes(selected.id)}
            onBack={() => go('Explorar')}
            onToggleSave={toggleSave}
            onPlanTrip={planTrip}
          />
        )}

        {screen === 'Planejador' && (
          <Planner
            draft={draft}
            setDraft={setDraft}
            onSaveDraft={() => notify('Rascunho salvo neste navegador.')}
            onSubmit={() => notify('Rascunho atualizado e salvo neste navegador.')}
            onNavigate={go}
            notify={notify}
          />
        )}

        {screen === 'Comunidade' && (
          <Community
            profileApi={profileApi}
            onNewPost={() => notify('Publicação de relatos entra na próxima etapa.')}
            onSavePost={() => notify('Salvamento de relatos será habilitado depois.')}
          />
        )}

        {screen === 'Transporte' && <Transport onNavigate={go} draft={draft} setDraft={setDraft} notify={notify} />}

        {screen === 'Perfil' && <Profile session={session} profileApi={profileApi} onNavigate={go} notify={notify} />}

        {screen === 'Descubra' && <Discover setDraft={setDraft} onNavigate={go} />}

        {screen === 'Hospedagem' && <Stays draft={draft} setDraft={setDraft} notify={notify} onNavigate={go} />}

        {screen === 'Fontes' && <DataSources />}

        {screen === 'Salvos' && (
          <Saved saved={saved} onOpenDestination={openDestination} onToggleSave={toggleSave} onNavigate={go} />
        )}

        <footer className="footer">
          <Brand compact />
          <span>Feito pra quem quer ver mais mundo. ✳</span>
          <span>Conceito visual · preços não verificados</span>
          <button className="back-link" onClick={() => go('Fontes')}>
            Fontes de dados
          </button>
        </footer>
      </main>

      <BottomNav screen={screen} onNavigate={go} />
      <Toast message={toast} />
    </div>
  );
}
