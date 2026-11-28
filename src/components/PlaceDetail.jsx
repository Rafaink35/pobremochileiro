import { useState } from 'react';
import { MapPin, Plus } from 'lucide-react';
import { TransportSearch } from './TransportSearch.jsx';
import { externalMapLinks } from '../services/geo.js';
import { describePricing } from '../services/stays/legacy.js';
import { stayLinks } from '../services/stays/stayLinks.js';

const yesNo = (v) => (v === true ? 'sim' : v === false ? 'não' : 'não informado');
const AMENITY_LABEL = {
  toilets: 'Banheiro',
  shower: 'Chuveiro',
  kitchen: 'Cozinha',
  drinkingWater: 'Água potável',
  power: 'Energia',
  wifi: 'Wi-Fi',
  dumpStation: 'Descarte de esgoto (motorhome)',
};
const dateOf = (iso) => (iso ? String(iso).slice(0, 10) : null);

function Row({ label, children }) {
  return (
    <p className="place-row">
      <b>{label}:</b> {children ?? 'não informado'}
    </p>
  );
}

const KIND_LABEL = { camp_site: 'Camping', caravan_site: 'Área de motorhome/caravana', hotel: 'Hotel', motel: 'Motel', guest_house: 'Pousada ou casa de hóspedes', hostel: 'Hostel', other: 'Hospedagem (tipo não identificado)' };

function CampingInfo({ c }) {
  const classified = c.pricing && c.pricing.class !== 'unavailable' ? describePricing(c.pricing) : null;
  // Preço só de valor explícito (`charge`, com moeda). A tag `fee` é observação: não é preço, gratuidade nem custo zero.
  const feeText = classified ?? (c.chargeText ? `valor mencionado na fonte: ${c.chargeText} (unidade e data do preço não informadas)` : 'não informado');
  const feeNote = c.feeTag ? `a fonte marca fee=${c.feeTag}: é uma observação sobre o local, não o preço da diária nem confirmação de gratuidade` : null;
  return (
    <>
      <Row label="Tipo">{KIND_LABEL[c.kind] ?? 'Hospedagem'}{c.stars ? ` · ${c.stars} estrela(s)` : ''}</Row>
      <Row label="Cidade / estado">{[c.city, c.state].filter(Boolean).join(' / ') || null}</Row>
      {(c.kind === 'camp_site' || c.kind === 'caravan_site') && (
        <>
          <Row label="Aceita barracas">{yesNo(c.tents)}</Row>
          <Row label="Aceita caravanas">{yesNo(c.caravans)}</Row>
        </>
      )}
      <Row label="Preço">{feeText}</Row>
      {feeNote && <Row label="Tag fee (observação)">{feeNote}</Row>}
      {c.registries?.includes('cadastur') && <Row label="Registro oficial">Cadastrado no Cadastur (Ministério do Turismo)</Row>}
      <ul className="amenity-list">
        {Object.entries(AMENITY_LABEL).map(([k, label]) => (
          <li key={k}>
            {label}: {yesNo(c.amenities[k])}
          </li>
        ))}
      </ul>
      <Row label="Horário (texto da fonte)">{c.openingHours}</Row>
      <Row label="Acesso">{c.access}</Row>
      <Row label="Site">
        {(() => {
          const site = stayLinks(c).find((l) => l.kind === 'website');
          if (site) return <a href={site.href} target="_blank" rel={site.rel}>{site.label}</a>;
          return c.website ? `${c.website} (endereço não aberto: só https é aceito)` : null; // sem link seguro: texto, nunca botão
        })()}
      </Row>
      {stayLinks(c).some((l) => l.kind === 'search') && (
        <Row label="Ver ou pesquisar">
          {stayLinks(c).filter((l) => l.kind === 'search').map((l) => (
            <a key={l.href} href={l.href} target="_blank" rel={l.rel}>{l.label}</a>
          ))}
        </Row>
      )}
      <Row label="Telefone">{c.phone}</Row>
      <Row label="E-mail">{c.email}</Row>
      <p className="flights-note">
        As fontes não garantem que este local está aberto, aceita hóspedes ou permite acampar hoje, e a disponibilidade
        nunca é presumida. Confirme com o local antes de ir.
      </p>
      {c.possibleDuplicates?.length > 0 && <p className="flights-note">Pode ser o mesmo local de outro resultado da lista (não foram unificados).</p>}
      {c.conflicts?.length > 0 && <p className="flights-note">Fontes divergem em: {c.conflicts.join(', ')}.</p>}
      {c.sources.map((s) => (
        <p key={`${s.provider}:${s.originalId}`} className="flights-note">
          Fonte: {s.attribution} · Licença: {s.licenseUrl ? <a href={s.licenseUrl} target="_blank" rel="noopener noreferrer">{s.license}</a> : s.license} ·{' '}
          {s.sourceUrl ? <a href={s.sourceUrl} target="_blank" rel="noopener noreferrer">{s.originalId}</a> : s.originalId} · coletado em {dateOf(s.collectedAt)}
          {s.lastEditedAt ? ` · última edição na fonte: ${dateOf(s.lastEditedAt)}` : ''}
        </p>
      ))}
    </>
  );
}

function WorkInfo({ o }) {
  return (
    <>
      <Row label="Anfitrião">{o.hostName}</Row>
      <Row label="Tipo de estabelecimento">{o.hostType}</Row>
      <Row label="Local">{[o.placeName, o.city, o.state].filter(Boolean).join(' · ') || null}</Row>
      <Row label="Atividades">{o.tasks.join(', ') || null}</Row>
      <Row label="Habilidades pedidas">{o.skills.join(', ') || null}</Row>
      <Row label="Horas de trabalho por semana">{o.hoursPerWeek}</Row>
      <Row label="Folgas por semana">{o.daysOffPerWeek}</Row>
      <Row label="Acomodação">{o.accommodation}</Row>
      <Row label="Refeições">{o.meals}</Row>
      <Row label="Período">{o.startDate || o.endDate ? `${o.startDate ?? '?'} a ${o.endDate ?? '?'}` : null}</Row>
      <Row label="Vagas">{o.spots}</Row>
      <Row label="Requisitos">{o.requirements}</Row>
      <Row label="Despesas do voluntário">{o.expenses}</Row>
      <Row label="Condições">{o.conditions}</Row>
      <Row label="Link do anfitrião">
        {o.externalUrl && (
          <a href={o.externalUrl} target="_blank" rel="noopener noreferrer">
            {o.externalUrl}
          </a>
        )}
      </Row>
      <p className="flights-note">
        Oportunidade aprovada em {dateOf(o.approvedAt) ?? 'data não informada'} · última atualização{' '}
        {dateOf(o.updatedAt) ?? 'não informada'}. Combine horas, comida e hospedagem por escrito antes de ir.
      </p>
    </>
  );
}

export function PlaceDetail({ kind, place, onBack, onAddToPlan, added }) {
  const [showRoute, setShowRoute] = useState(false);
  const name = (kind === 'work_exchange' ? place.hostName : place.name) ?? 'Local sem nome';
  const links = externalMapLinks(place.lat, place.lon);
  const destination = { name, lat: place.lat, lon: place.lon };
  return (
    <article className="place-detail paper-card">
      <button className="back-link" onClick={onBack}>
        ← Voltar para a lista
      </button>
      <h2>{name}</h2>
      <p>
        <MapPin size={15} aria-hidden="true" />{' '}
        {place.lat !== null ? `${place.lat.toFixed(5)}, ${place.lon.toFixed(5)}` : 'Coordenadas não disponíveis'}
        {links && (
          <>
            {' · '}
            <a href={links.openStreetMap} target="_blank" rel="noopener noreferrer">Ver no mapa</a>
          </>
        )}
      </p>
      {kind === 'work_exchange' ? <WorkInfo o={place} /> : <CampingInfo c={place} />}
      <div className="plan-add">
        <button className="btn-primary" onClick={() => setShowRoute((v) => !v)} aria-expanded={showRoute}>
          Como chegar
        </button>
        <button className="btn-outline" onClick={onAddToPlan} disabled={added}>
          <Plus size={14} aria-hidden="true" /> {added ? 'Já está no planejador ✓' : 'Adicionar ao planejador'}
        </button>
      </div>
      {showRoute && <TransportSearch destination={destination} />}
    </article>
  );
}
