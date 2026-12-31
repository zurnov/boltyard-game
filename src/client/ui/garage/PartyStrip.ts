// The garage's party strip (issue #120, parties 1/6 of #27), in the garage's bottom bar beside
// the robot platforms (the design put it at the top right; the hub's robot card fills that space
// at 1280 × 720). Not in a party: one "+ Party" button. In one: a "Party 3/5" button (with a count
// of unread lines) that opens a panel beside it, over the stage floor: Copy invite (the ?party=CODE link, never the
// server's join code), the code, the members (a crown on the leader, ✓ on signed-in pilots), per
// member Make leader / Remove (leader only) and Report, a ⋯ menu with New code and Leave, and the
// party chat, each line tagged "Party" in a colour lobby chat does not use. The panel opens by
// itself when the party is made or joined.
// Issue #121: each member shows a tick when ready to queue, else a dot and where they are
// (Practice, In a lobby, In a battle, Not ready); members switch their own Ready, and the leader
// reads who the queueing waits for ("Waiting for Bo (Practice)").
// Draws PartyLink's state; every name and line from the server goes in with textContent.

import { PARTY_AWAY_GRACE_MS } from '../../../shared/net/party';
import { PARTY_STATE_LABEL } from '../../../shared/net/partyQueue';
import { MAX_CHAT_LENGTH } from '../../../shared/net/protocol';
import type { PartyLink } from '../../net/PartyLink';
import { openReportDialog } from '../common/reportDialog';
import { copyText, h } from '../dom';
import './party.css';

function button(cls: string, text: string, act: string, data: Record<string, string | number> = {}): HTMLButtonElement {
  const b = h('button', cls);
  b.type = 'button';
  b.textContent = text;
  b.dataset.party = act;
  for (const [k, v] of Object.entries(data)) b.dataset[k] = String(v);
  return b;
}

export class PartyStrip {
  readonly root: HTMLDivElement;
  private menuOpen = false;
  /** The panel above the bar is open. */
  private open = false;
  /** The party (by id) the panel last showed, and how many log lines were seen there. */
  private shownParty: string | null = null;
  private seenLines = 0;
  private copiedTimer = 0;
  private copied = false;
  /** A game server is there to make a party on (else the strip hides while not in a party). */
  private available = false;
  /** Keep what is being typed across redraws. */
  private draft = '';

  constructor(
    private readonly link: PartyLink,
    /** Where the report dialog opens. */
    private readonly modalParent: HTMLElement,
  ) {
    this.root = h('div', 'party-strip');
    this.root.setAttribute('aria-label', 'Party');
    this.root.addEventListener('click', (e) => this.onClick(e));
    this.root.addEventListener('keydown', (e) => this.onKey(e));
    this.root.addEventListener('input', (e) => {
      const t = e.target as HTMLInputElement;
      if (t.classList.contains('party-strip__input')) this.draft = t.value;
    });
    this.render();
  }

  /** Issue #120: whether this page has a game server (Game's server reach); without one there is no "+ Party". */
  setAvailable(on: boolean): void {
    this.available = on;
    this.render();
  }

  render(): void {
    const v = this.link.view;
    this.root.hidden = !v && !this.link.connected && !this.available;
    const focusChat = document.activeElement?.classList.contains('party-strip__input') ?? false;
    this.root.replaceChildren();
    this.root.dataset.state = v ? 'party' : this.link.connected ? 'connecting' : 'none';
    if (!v) {
      this.open = false;
      this.shownParty = null;
      // After a party ended under them (a server restart) its leader is offered a new one by name.
      const again = !!this.link.ended?.wasLeader;
      const b = button('by-btn party-strip__make', this.link.connected ? 'Party…' : again ? 'Make a new party' : '+ Party', 'create');
      b.disabled = this.link.connected;
      b.title = this.link.ended ? `. Make a new party and send the new invite link` : 'Make a party and invite friends with a link: you stay together in the garage';
      this.root.append(b);
      return;
    }
    // A party made or joined just now: the panel opens with its code and Copy invite.
    if (this.shownParty !== v.id) {
      this.shownParty = v.id;
      this.open = true;
    }
    if (this.open) this.seenLines = this.link.lines.length;
    const unread = Math.max(0, this.link.lines.length - this.seenLines);
    const toggle = button(`by-btn party-strip__toggle${this.open ? ' is-open' : ''}`, `Party ${v.members.length}/${v.max}`, 'toggle');
    toggle.setAttribute('aria-expanded', String(this.open));
    toggle.title = this.open ? 'Hide the party' : 'Show the party: members, invite link and party chat';
    if (unread) {
      const badge = h('span', 'party-strip__unread');
      badge.textContent = String(Math.min(unread, 99));
      toggle.append(badge);
    }
    this.root.append(toggle);
    if (!this.open) return;
    const panel = h('div', 'party-strip__panel');
    this.root.append(panel);
    const head = h('div', 'party-strip__head');
    const title = h('b', 'party-strip__title');
    title.textContent = `Party ${v.members.length}/${v.max}${v.open === false ? ' · invite only' : ''}`;
    const copy = button('by-btn by-btn--sm party-strip__copy', this.copied ? 'Copied' : 'Copy invite', 'copy');
    copy.title = 'Copy the invite link: whoever opens it joins your party';
    const more = button('by-btn by-btn--sm by-btn--ghost party-strip__more', '⋯', 'menu');
    more.title = 'Party options';
    more.setAttribute('aria-expanded', String(this.menuOpen));
    head.append(title, copy, more);
    panel.append(head);
    // Issue #122: the party's connection dropped: it is kept (5 minutes on the server) while this reconnects.
    if (this.link.reconnecting) {
      const st = h('div', 'party-strip__status');
      st.setAttribute('role', 'status');
      st.textContent = 'Reconnecting to your party…';
      panel.append(st);
    }
    const code = h('div', 'party-strip__code by-sub');
    code.append('Code ');
    const b = h('b', 'party-code');
    b.textContent = v.code;
    code.append(b);
    panel.append(code);
    if (this.menuOpen) {
      const menu = h('div', 'party-strip__menu');
      if (this.link.isLeader) menu.append(button('by-btn by-btn--sm', 'New code', 'code'));
      // Issue #125: friends can Join from their Friends panel, or (invite only) Ask to join.
      if (this.link.isLeader) {
        const open = button('by-btn by-btn--sm', this.link.open ? 'Make invite only' : 'Let friends join', 'open');
        open.title = this.link.open ? 'Friends then ask to join, and you decide' : 'Friends can then join from their Friends panel';
        menu.append(open);
      }
      menu.append(button('by-btn by-btn--sm by-btn--ghost', 'Leave party', 'leave'));
      panel.append(menu);
    }
    const list = h('ul', 'party-strip__members');
    for (const m of v.members) {
      const li = h('li', `party-member${m.id === v.leader ? ' is-leader' : ''}${m.id === v.you ? ' is-you' : ''}${m.away ? ' is-away' : ''}`);
      li.dataset.member = String(m.id);
      const crown = h('span', 'party-member__crown');
      crown.textContent = m.id === v.leader ? '♛' : '';
      crown.title = m.id === v.leader ? 'Party leader' : '';
      const name = h('span', 'party-member__name');
      name.textContent = m.name;
      li.append(crown, name);
      if (m.verified) {
        const ok = h('span', 'party-member__ok');
        ok.textContent = '✓';
        ok.title = 'Signed-in pilot';
        li.append(ok);
      }
      if (m.away) {
        // Issue #122: their connection went; the place is kept for 5 minutes (it also holds the party's queueing, #121).
        const away = h('span', 'party-member__away by-sub');
        away.textContent = 'away';
        away.title = `Lost the connection: their place is kept for ${PARTY_AWAY_GRACE_MS / 60_000} minutes`;
        li.dataset.ready = 'false';
        li.dataset.state = 'away';
        li.append(away);
      } else {
        // Issue #121: a tick for a member ready to queue, a dot and where they are otherwise.
        const state = m.state ?? 'garage';
        const isReady = state === 'garage' && m.ready !== false;
        const where = state === 'garage' ? 'Not ready' : PARTY_STATE_LABEL[state];
        const mark = h('span', `party-member__ready${isReady ? ' is-ready' : ''}`);
        mark.textContent = isReady ? '✔' : '•';
        mark.title = isReady ? 'Ready' : where;
        li.dataset.ready = String(isReady);
        li.dataset.state = state;
        li.append(mark);
        if (!isReady) {
          const label = h('span', 'party-member__state by-sub');
          label.textContent = where;
          li.append(label);
        }
      }
      if (m.id === v.you) {
        const you = h('span', 'party-member__you by-sub');
        you.textContent = 'you';
        li.append(you);
        if (m.id !== v.leader) {
          const r = button('by-btn by-btn--sm by-btn--ghost party-strip__ready', this.link.isReady ? 'Not ready' : 'Ready', 'ready');
          r.title = this.link.isReady ? 'Hold the party: the leader waits until you are ready' : 'Ready: the leader can queue the party';
          li.append(r);
        }
      } else {
        const acts = h('span', 'party-member__acts');
        if (this.link.isLeader) {
          const lead = button('party-act', '♛', 'promote', { member: m.id });
          lead.title = `Make ${m.name} the party leader`;
          const kick = button('party-act', '✕', 'kick', { member: m.id });
          kick.title = `Remove ${m.name} from the party`;
          acts.append(lead, kick);
        }
        const rep = button('party-act', '⚑', 'report', { member: m.id });
        rep.title = `Report ${m.name}`;
        acts.append(rep);
        li.append(acts);
      }
      list.append(li);
    }
    panel.append(list);
    // Issue #121: who the party's queueing waits for (the leader's PLAY says the same).
    if (v.members.length >= 2) {
      const wait = h('div', 'party-strip__wait by-sub');
      wait.textContent = this.link.queueBlocker ?? 'Everyone is ready — PLAY takes the whole party';
      panel.append(wait);
    }
    const log = h('div', 'party-strip__log');
    log.setAttribute('role', 'log');
    for (const l of this.link.lines) {
      const row = h('div', `party-line${l.from === null ? ' party-line--sys' : ''}`);
      const tag = h('span', 'party-tag');
      tag.textContent = 'Party';
      row.append(tag, ' ');
      if (l.from !== null) {
        const who = h('b', 'party-line__from');
        who.textContent = `${l.from}:`;
        row.append(who, ' ');
      }
      row.append(document.createTextNode(l.text));
      log.append(row);
    }
    panel.append(log);
    if (this.link.chatOn) {
      const input = h('input', 'by-input party-strip__input');
      input.maxLength = MAX_CHAT_LENGTH;
      input.placeholder = 'Party chat — Enter to send';
      input.setAttribute('aria-label', 'Party chat');
      input.value = this.draft;
      panel.append(input);
      if (focusChat) input.focus();
    }
    log.scrollTop = log.scrollHeight;
  }

  private memberName(id: number): string {
    return this.link.view?.members.find((m) => m.id === id)?.name ?? '';
  }

  private onClick(e: MouseEvent): void {
    const t = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-party]');
    if (!t || t.disabled) return;
    const member = Number(t.dataset.member);
    switch (t.dataset.party) {
      case 'create':
        this.link.create();
        break;
      case 'copy': {
        const url = this.link.inviteLink;
        if (url) void copyText(url);
        this.copied = true;
        window.clearTimeout(this.copiedTimer);
        this.copiedTimer = window.setTimeout(() => {
          this.copied = false;
          this.render();
        }, 2000);
        break;
      }
      case 'toggle':
        this.open = !this.open;
        this.menuOpen = false;
        break;
      case 'menu':
        this.menuOpen = !this.menuOpen;
        break;
      case 'code':
        this.menuOpen = false;
        this.link.newCode();
        break;
      case 'open':
        this.menuOpen = false;
        this.link.setOpen(!this.link.open);
        break;
      case 'leave':
        this.menuOpen = false;
        this.link.leave();
        break;
      case 'promote':
        this.link.promote(member);
        break;
      case 'ready':
        this.link.setReady(!this.link.isReady);
        break;
      case 'kick':
        this.link.kick(member);
        break;
      case 'report': {
        const name = this.memberName(member);
        if (name) openReportDialog(this.modalParent, name, (reason) => this.link.report(name, reason), 'Whoever runs this server sees your report with the recent party chat. The pilot is not told.');
        break;
      }
    }
    this.render();
  }

  private onKey(e: KeyboardEvent): void {
    const t = e.target as HTMLInputElement;
    if (!t.classList.contains('party-strip__input')) return;
    // The garage's own keys (Escape, shortcuts) do not fire while typing here.
    e.stopPropagation();
    if (e.key !== 'Enter') return;
    e.preventDefault();
    this.link.say(t.value);
    this.draft = '';
    t.value = '';
  }
}
