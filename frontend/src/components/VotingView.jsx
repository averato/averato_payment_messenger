import { useEffect, useState } from 'react'
import * as aver from '../lib/aver.js'
import { fmtDate, fmtWhen, t } from '../lib/i18n.js'
import Sign from './Sign.jsx'
import * as vote from '../lib/vote.js'

// Voting in the customer ring (Averato_Democratic_Governance_Public_Mandatory_
// Voting v0.1.1). Three things this screen must get right, because they are the
// document's own invariants and not presentation:
//
//   GV-02  every eligible member must cast a valid ballot — so the duty, the
//          deadline and the consequence are said plainly, never implied;
//   §4.1   an explicit abstention IS a vote and discharges the duty; doing
//          nothing is not, so abstaining is offered as an equal option;
//   GV-01  a ballot is attributable and visible to the other members of this
//          ring, and to nobody outside it — so the record is shown, and the
//          person is told that their own vote is as visible as everyone else's
//          before they cast it (§3 risk note).
//
// GV-06: an agent may not vote in a member's place. Nothing here is reachable by
// an agent, and the ballot is signed by the member's own wallet.

const short = (a) => (a ? `${String(a).slice(0, 6)}…${String(a).slice(-4)}` : '—')

function left(ms) {
  if (ms === null || ms === undefined) return null
  if (ms <= 0) return t('the time to vote has passed')
  const h = Math.floor(ms / 3600e3), m = Math.floor((ms % 3600e3) / 60e3)
  if (h >= 48) return t('{days} days left', { days: Math.floor(h / 24) })
  if (h > 1) return t('{hours} hours left', { hours: h })
  if (h === 1) return t('one hour left')
  const mins = Math.max(1, m)
  return mins === 1 ? t('one minute left') : t('{minutes} minutes left', { minutes: mins })
}

export default function VotingView({ onBack }) {
  const [list, setList] = useState(null)
  const [open, setOpen] = useState(null)
  const [tick, setTick] = useState(0)
  const [trouble, setTrouble] = useState(null)
  useEffect(() => {
    vote.votes()
      .then((x) => setList(x?.votes ?? x?.proposals ?? []))
      .catch((e) => setTrouble(e.code === 'CHAIN_UNAVAILABLE' || e.status === 503 ? 'chain' : (e.code ?? e.message)))
  }, [tick])

  if (open) return <Proposal id={open} onBack={() => { setOpen(null); setTick((x) => x + 1) }} />
  return (
    <div className="screen">
      <div className="row">
        <button className="btn small" onClick={onBack}>← {t('Back')}</button>
        <b className="grow" style={{ textAlign: 'center' }}>🗳 {t('Decisions of my ring')}</b>
      </div>
      {trouble === 'chain' && <div className="card"><p className="error">{t('The chain did not answer just now, so some of this may be missing rather than empty.')}</p></div>}
      {trouble && trouble !== 'chain' && <div className="card"><p className="error">{String(trouble).replace(/_/g, ' ')}</p></div>}
      {list === null && !trouble && <div className="card faint">…</div>}
      <Members />
      {list?.length === 0 && <div className="card"><p className="hint">{t('Nothing is being decided just now. When something is, you must vote on it.')}</p></div>}
      {(list ?? []).map((p) => {
        const s = vote.readBallotState(p)
        return (
          <div key={p.proposal_id} className="card">
            <div className="row">
              <div className="grow">
                <b>{p.title ?? p.proposal_id}</b>
                <div className="faint">{s.voted
                  ? t('You voted: {choice}', { choice: t(String(s.mine.choice)) })
                  : (s.closed ? t('You did not vote') : t('You have not voted yet'))}</div>
                {!s.closed && <div className={s.voted ? 'faint' : 'error'}>{left(s.msLeft)}</div>}
              </div>
              <button className="btn small primary" onClick={() => setOpen(p.proposal_id)}>{t('Open')}</button>
            </div>
          </div>
        )
      })}
    </div>
  )
}

function Members() {
  const [ring, setRing] = useState(null)
  const [list, setList] = useState(null)
  const [me, setMe] = useState(null)
  const [showing, setShowing] = useState(false)
  const [who, setWho] = useState('')
  const [how, setHow] = useState('')
  const [msg, setMsg] = useState(null)
  const [newName, setNewName] = useState('')
  const [tick, setTick] = useState(0)
  useEffect(() => {
    vote.ring().then(setRing).catch(() => {})
    vote.members().then((x) => setList(x?.members ?? [])).catch(() => {})
    aver.participantIdOf().then(setMe).catch(() => {})
  }, [tick])
  if (!ring) return null
  const creator = me && ring.creator_id === me
  return (
    <div className="card">
      <div className="row">
        <div className="grow">
          <b>👥 {vote.ringLabel(ring) ?? t('My ring')}</b>
          {vote.formerNames(ring).length > 0 && <div className="faint small">{t('formerly {names}', { names: vote.formerNames(ring).map((x) => x.name).join(', ') })}</div>}
          <div className="faint">{list === null
            ? '…'
            : t('{n} members', { n: list.length })}{creator ? ` · ${t('you created this ring')}` : ''}</div>
        </div>
        <button className="btn small" onClick={() => setShowing(!showing)}>{showing ? t('Hide') : t('Show')}</button>
      </div>
      {showing && (
        <>
          {(list ?? []).map((m) => (
            <div key={m.participant_id ?? m.member} className="row line">
              <div className="grow small">{m.name ?? short(m.member)}
                <div className="faint mono">{short(m.member ?? m.participant_id)}</div>
                {m.verified_by && <div className="faint small">{t('checked by {who}', { who: m.verified_by })}</div>}
              </div>
              {creator && m.participant_id !== ring.creator_id && (
                <button className="btn small" onClick={async () => {
                  setMsg(null)
                  try { await vote.setMemberState(m.participant_id, 'suspended', 'suspended by the ring\'s creator'); setTick((x) => x + 1) }
                  catch (e) { setMsg(vote.memberRefusal(e.code) ? t(vote.memberRefusal(e.code)) : String(e.code ?? e.message).replace(/_/g, ' ')) }
                }}>{t('Suspend')}</button>
              )}
            </div>
          ))}
          {creator && (
            <form onSubmit={async (e) => {
              e.preventDefault(); setMsg(null)
              const why = vote.checkRingName(newName)
              if (why) { setMsg(t(vote.memberRefusal(why))); return }
              try { await vote.rename(newName); setNewName(''); setTick((x) => x + 1) }
              catch (e2) { setMsg(vote.memberRefusal(e2.code) ? t(vote.memberRefusal(e2.code)) : String(e2.code ?? e2.message).replace(/_/g, ' ')) }
            }}>
              <div className="faint small">{t('The ring keeps its number for good; the name is yours to choose, and every earlier name stays on record. A ring can be renamed once in 30 days.')}</div>
              <input className="field" placeholder={t('A new name for the ring')} value={newName} onChange={(e) => setNewName(e.target.value)} />
              <button className="btn small" disabled={newName.trim().length < 3}>{t('Rename the ring')}</button>
            </form>
          )}
          {creator
            ? <form onSubmit={async (e) => {
                e.preventDefault(); setMsg(null)
                try { await vote.admit(who.trim(), how.trim()); setWho(''); setHow(''); setTick((x) => x + 1) }
                catch (e2) { setMsg(vote.memberRefusal(e2.code) ? t(vote.memberRefusal(e2.code)) : String(e2.code ?? e2.message).replace(/_/g, ' ')) }
              }}>
                <div className="faint small">{t('You created this ring, so you are the one who checks that its members are real. What you write here is kept beside them.')}</div>
                <input className="field" placeholder={t('Their AVER id, or the account they show you')} value={who} onChange={(e) => setWho(e.target.value.trim())} />
                <input className="field" placeholder={t('How you checked who they are')} value={how} onChange={(e) => setHow(e.target.value)} />
                <button className="btn small primary" disabled={!who || how.trim().length < 3}>{t('Admit them')}</button>
              </form>
            : <p className="faint small" style={{ margin: 0 }}>{t('Members are admitted by the person who created this ring, who checks that each one is real.')}</p>}
          {msg && <p className="error">{msg}</p>}
        </>
      )}
    </div>
  )
}

// The notices the Ledger sends while a vote is open (notice in the member's own
// part): the opening, two reminders, and a final one.
const NOTICE = {
  opening: 'The vote is open.',
  reminder_1: 'A reminder: you have not voted yet.',
  reminder_2: 'A second reminder: you have not voted yet.',
  final: 'Final notice: the vote closes soon, and your ring records who has not voted.',
}

function Proposal({ id, onBack }) {
  const [p, setP] = useState(null)
  const [why, setWhy] = useState(null)
  const [choice, setChoice] = useState(null)
  const [text, setText] = useState(null)
  const [chk, setChk] = useState(null)
  const [answer, setAnswer] = useState(null)
  const [tick, setTick] = useState(0)
  const [showing, setShowing] = useState(false)
  useEffect(() => {
    vote.mine(id).then(setP).catch((e) => setWhy(e.code === 'CHAIN_UNAVAILABLE' || e.status === 503 ? 'chain' : (e.code ?? e.message)))
  }, [id, tick])

  const signing = (shown, checked) => new Promise((resolve) => {
    setChk(checked ?? null); setText(shown); setAnswer(() => (ok) => { setText(null); resolve(ok) })
  })
  const send = () => async () => {
    setWhy(null)
    try {
      // The nonce is made here, not by the Ledger: it is what keeps the chain's
      // root unreadable from outside the ring, so the phone should be the one
      // that knows it first.
      await vote.cast(id, choice, signing)
      setChoice(null); setTick((x) => x + 1)
    } catch (e) {
      if (e.code === 'cancelled') return
      setWhy(e.code === 'the_agent_signs_this_one' ? 'only_you_may_vote' : (e.code ?? e.message))
    }
  }

  if (text) return <div className="screen"><div className="card"><Sign text={text} checked={chk} onAnswer={(ok) => answer(ok)} label={t('Sign my vote')} /></div></div>
  if (!p) return <div className="screen"><div className="card faint">…</div></div>

  return (
    <div className="screen">
      <div className="row">
        <button className="btn small" onClick={onBack}>← {t('Back')}</button>
        <b className="grow" style={{ textAlign: 'center' }}>🗳 {t('Decision')}</b>
      </div>

      {/* The duty, before anything else. GV-02, §4.2: a person must know that
          they must vote, by when, and what happens if they do not. */}
      {!p.voted && !p.closed && (
        <div className="card">
          <b>{t('You must vote on this')}</b>
          {/* The Ledger's notice stage was read and never shown, so a member
              could not tell a first reminder from the final notice. */}
          {NOTICE[p.notice] && <div className={p.notice === 'final' ? 'error' : 'faint'}>{t(NOTICE[p.notice])}</div>}
          <p className="faint" style={{ margin: 0 }}>{t('Every member of this ring votes on every decision put to it. Choosing to abstain is a vote and counts; not voting at all does not.')}</p>
          <div className="error">{left(p.msLeft)}{p.inCure ? ` · ${t('this is the last chance before you are recorded as not having voted')}` : ''}</div>
          <div className="faint">{p.consequence
            ? t('If you do not vote: {what}', { what: p.consequence })
            : t('Your ring records who has not voted, and reminds them.')}</div>
        </div>
      )}

      <div className="card">
        <div className="faint">{t('Version {v}', { v: p.version })}{p.closes ? ` · ${t('closes {when}', { when: fmtWhen(p.closes) })}` : ''}</div>
        {p.dossier?.title && <b>{p.dossier.title}</b>}
        {p.dossier?.problem && <p>{p.dossier.problem}</p>}
        {p.dossier?.cost_kwh_e && <div className="faint">{t('Cost: {amount} kWh-e', { amount: aver.fmt(String(p.dossier.cost_kwh_e)) })}</div>}
        {p.thresholds?.approve && <div className="faint">{t('It passes with {rule}', { rule: p.thresholds.approve })}</div>}
      </div>

      {/* The ballot. An abstention sits beside the others, not beneath them. */}
      {!p.closed && (
        <div className="card">
          <h3>{p.voted ? t('Change my vote') : t('My vote')}</h3>
          {(p.options?.length ? p.options : vote.CHOICES).map((raw) => {
            const id = typeof raw === 'string' ? raw : raw.id
            const label = typeof raw === 'string' ? t(raw) : (raw.label ?? t(String(raw.id)))
            return (
              <label key={id} className="row">
                <input type="radio" name="choice" checked={choice === id} onChange={() => setChoice(id)} />
                {label}
              </label>
            )
          })}
          <p className="faint" style={{ margin: 0 }}>{t('Your vote is signed by you, and the other members of this ring can see how you voted. Nobody outside the ring can.')}</p>
          <button className="btn primary" disabled={!choice} onClick={send()}>{p.voted ? t('Change it') : t('Sign my vote')}</button>
          {why === 'only_you_may_vote' && <p className="error">{t('Only you can cast your vote: no agent and no representative may do it for you.')}</p>}
          {why && why !== 'only_you_may_vote' && <p className="error">{String(why).replace(/_/g, ' ')}</p>}
        </div>
      )}

      {/* What was recorded, and whether it is what the chain sealed. §3.2: a
          voter must be able to verify that the record matches what they chose. */}
      {p.voted && (
        <div className="card">
          <b>{t('What was recorded for you')}</b>
          <div className="faint">{t('{choice}, {when}', { choice: t(String(p.mine.choice)), when: fmtWhen(p.mine.cast_at ?? p.mine.at) })}</div>
          {(p.mine.versions ?? []).length > 1 && <div className="faint small">{t('You changed your vote {n} times; every version is kept.', { n: p.mine.versions.length - 1 })}</div>}
          {(() => {
            const v = vote.verifyMine(p, vote)
            if (!v) return <p className="faint">{t('Nothing is sealed on the chain yet; that happens when the vote closes.')}</p>
            if (v.ok === true) return <p className="good">{t('This phone checked it against the sealed record on the chain: it is there, unchanged.')}</p>
            if (v.ok === false) return <p className="error">{t('This phone could not find your vote in what the chain sealed. Ask your ring before relying on the result.')}</p>
            return <p className="faint">{t('How each member voted is shown once the vote closes.')}</p>
          })()}
        </div>
      )}

      {/* The ring's own record: everyone's vote, and who has not voted. This is
          the point of there being no secret ballots. */}
      <div className="card">
        <div className="row">
          <b className="grow">{t('How my ring voted')}</b>
          <button className="btn small" onClick={() => setShowing(!showing)}>{showing ? t('Hide') : t('Show')}</button>
        </div>
        {p.result && (
          <>
            <div className="faint">{Object.entries(p.result.counts ?? {}).map(([k, n]) => `${t(String(k))}: ${n}`).join(' · ')}</div>
            <div><b>{t(String(p.result.outcome))}</b> <span className="faint">{t('by {rule}', { rule: t(String(p.result.rule ?? p.rule)) })}</span></div>
            <div className="faint small">{t('{voted} of {registered} members voted', { voted: p.result.voted, registered: p.result.registered })}</div>
          </>
        )}
        {/* A root is not a seal. It counts as sealed only when the chain holds
            it in a block that is final; until then the screen says so, because
            a ring should not be told its record is settled when a
            reorganisation could still drop it. */}
        {p.root && (
          <div className="faint small">
            {p.seal === 'final'
              ? <span className="mono">{t('Sealed on the chain: {root}', { root: String(p.root).slice(0, 16) + '…' })}</span>
              : <>{t('Written to the chain, not yet final. Until it is, this record could still change.')}
                 <div className="mono">{String(p.root).slice(0, 16) + '…'}</div></>}
          </div>
        )}
        {!p.root && p.closed && p.seal !== 'final' && (
          <div className="faint small">{t('The vote has closed and its record is not on the chain yet.')}</div>
        )}
        {!p.ballots && (
          <p className="faint small" style={{ margin: 0 }}>{p.visible === 'live'
            ? t('Nobody has voted yet.')
            : t('How each member voted is shown once the vote closes.')}</p>
        )}
        {showing && p.ballots && (
          <>
            {p.ballots.map((b) => (
              <div key={b.member + b.cast_at} className="row line">
                <div className="grow small">{b.name ?? short(b.member)}<div className="faint mono">{short(b.member)}</div></div>
                <div className="faint small">{t(String(b.choice))} · {fmtWhen(b.cast_at)}</div>
              </div>
            ))}
            {(p.result?.non_voters ?? []).length > 0 && (
              <>
                <div className="faint small">{t('Have not voted ({n}):', { n: p.result.non_voters.length })}</div>
                <div className="mono small">{p.result.non_voters.map((m) => short(m.member ?? m)).join(', ')}</div>
              </>
            )}
            <p className="faint small" style={{ margin: 0 }}>{t('This record is for the members of this ring. It is not visible to other rings, to the group, to any agent or to anyone else.')}</p>
          </>
        )}
      </div>

      {/* §4.3(4) — a person who could not vote has not refused to. The Ledger
          has no route for reporting that yet, so this says what is true rather
          than offering a button that goes nowhere. */}
      {!p.voted && !p.closed && (
        <div className="card">
          <p className="faint" style={{ margin: 0 }}>{t('If something stops you voting — an outage, a device that will not work — tell your ring. Nothing here can report it for you yet.')}</p>
        </div>
      )}
    </div>
  )
}
