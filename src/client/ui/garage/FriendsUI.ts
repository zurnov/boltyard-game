// The Friends panel in the garage (issue #123, parties phase 4): opened from the account chip's
// menu. Signed-in pilots send requests by exact name, answer the ones they got, withdraw or remove,
// unblock pilots they blocked in a lobby, and choose who can send them requests. Issue #124: each
// friend shows where they are (live, from the garage socket's presence), online friends first and
// friends in one party together, and the Privacy section has the three switches (who sees you
// online, with "Appear offline"; who can invite you; who can send you requests). A guest (or a
// browser signed out) sees the panel disabled with a sign-in hint. Its own module, apart from the
// account dialogs and from the party strip (#120). Logic and the API are in profile/friends.ts.
// Issue #125: an online friend's row offers Join (their open party, or their listed lobby), Ask to
// join (an invite-only party) and Invite (to your party); which ones is presence.ts's
// friendActions. Joining while in a party of two or more asks once more ("Leave party?").
// Issue #35: each friend's row has Profile, which opens their pilot card.
// Uses data-fr, so neither GarageUI's nor AccountUI's click handlers react to these elements.

import { NAME_MAX } from '../../profile/account';
import { friendActions, friendGroups, presenceLabel } from '../../../shared/net/presence';
import { INVITE_TARGET_GAP_MS } from '../../../shared/net/partyInvite';
import { friendSections, type Friend, type Friends, type FriendsResult, type FriendsView, type SocialSettings } from '../../profile/friends';
import { esc, h, type Overlays } from '../dom';

export interface FriendsUIHooks {
  /** Open the account dialog (create or sign in) — the guest's way in. */
  signIn(tab: 'create' | 'login'): void;
  /** A pilot was unblocked on the server: let them back on this device too (the lobby's Block list). */
  unblocked?(name: string): void;
  /** Issue #125: your party's label ("P7"), or null: none. */
  party?(): string | null;
  /** Issue #125: whether joining another party leaves a party of two or more (Join asks once more). */
  leavesParty?(): boolean;
  /** Issue #125: invite a friend, ask to join their party, Join their party, or Join their listed lobby by its code. */
  invite?(account: string): void;
  ask?(account: string): void;
  joinFriend?(account: string): void;
  joinRoom?(code: string): void;
  /** Issue #35: open a pilot's card by name (a friend's Profile). */
  viewPilot?(name: string): void;
}

export class FriendsUI {
  private dialog: HTMLDivElement | null = null;
  private view: FriendsView | null = null;
  /** The friend whose Remove was pressed once (a second press removes). */
  private armed: string | null = null;
  private status = { text: '', bad: false };
  private busy = false;
  /** Issue #125: the friend whose Join was pressed once (leaving a party: a second press joins). */
  private armedJoin: string | null = null;
  /** Issue #125: when each friend was last invited or asked (the button rests for the server's 30 s limit). */
  private readonly invited = new Map<string, number>();
  /** Issue #125: friends whose party was just asked (not invited): the status line says "Asked". */
  private readonly asking = new Set<string>();

  constructor(
    private readonly root: HTMLElement,
    private readonly friends: Friends,
    private readonly ui: Overlays,
    private readonly hooks: FriendsUIHooks,
  ) {
    // Issue #124: friends' presence redraws the open panel (at most once a second: the server's batch).
    friends.onPresence(() => {
      if (this.dialog && this.view && !this.busy) this.render();
    });
  }

  get isOpen(): boolean {
    return !!this.dialog;
  }

  /** Issue #125: the server took an invite or ask to this friend: say so. */
  inviteSent(account: string): void {
    const name = this.view?.friends.find((f) => f.id === account)?.name;
    if (!this.dialog || !name) return;
    this.status = { text: this.asking.delete(account) ? `Asked to join ${name}'s party.` : `Invite sent to ${name}.`, bad: false };
    this.invited.set(account, performance.now());
    if (!this.busy) this.render();
  }

  /** Issue #125: a party refusal (the garage socket's `denied`) while the panel is open: shown here too. */
  refused(text: string): void {
    if (this.dialog) this.say(text, true);
  }

  /** Open the panel (and read the list when signed in). */
  open(): void {
    this.view = null;
    this.armed = null;
    this.armedJoin = null;
    this.status = { text: '', bad: false };
    this.mount();
    this.render();
    if (this.friends.available) void this.run(() => this.friends.list(), '');
  }

  close(): void {
    this.dialog?.remove();
    this.dialog = null;
    window.removeEventListener('focus', this.onFocus);
  }

  /** Back to this window with the panel open: read the list again (requests may have come meanwhile; presence is live, the list is not). */
  private readonly onFocus = (): void => {
    if (this.dialog && this.friends.available && !this.busy) void this.run(() => this.friends.list(), this.status.text);
  };

  private mount(): void {
    this.close();
    this.ui.hideTip();
    const m = h('div', 'by-modal g-modal g-acctdlg g-friends');
    m.innerHTML = '<div class="by-modal__box g-acctset__box g-friends__box" role="dialog" aria-modal="true" aria-label="Friends" tabindex="-1"></div>';
    m.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        this.close();
      } else if (e.key === 'Enter' && (e.target as HTMLElement).matches('[data-f="friend-name"]')) {
        e.preventDefault();
        this.send();
      }
    });
    m.addEventListener('click', (e) => {
      if (e.target === m) return this.close();
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-fr]');
      if (t && !(t as HTMLButtonElement).disabled) this.onAction(t.dataset.fr!, t.dataset.id ?? '', t.dataset.name ?? '');
    });
    this.root.appendChild(m);
    this.dialog = m;
    window.addEventListener('focus', this.onFocus);
  }

  private box(): HTMLElement | null {
    return this.dialog?.querySelector<HTMLElement>('.g-friends__box') ?? null;
  }

  private render(): void {
    const box = this.box();
    if (!box) return;
    const typed = box.querySelector<HTMLInputElement>('[data-f="friend-name"]')?.value ?? '';
    const focused = (document.activeElement as HTMLElement | null)?.dataset?.f === 'friend-name';
    const signedIn = this.friends.available;
    const section = (title: string, body: string, cls = ''): string => `<section class="g-acctset__sec ${cls}"><div class="g-acctset__head">${title}</div>${body}</section>`;
    const add = `<div class="g-acctset__row">
        <label class="g-acctdlg__field"><span class="by-sub">Pilot name</span><input class="by-input" data-f="friend-name" maxlength="${NAME_MAX + 8}" aria-label="Pilot name to add" spellcheck="false" autocomplete="off" value="${esc(typed)}" ${signedIn ? '' : 'disabled'} /></label>
        <button class="by-btn by-btn--primary" data-fr="send" ${signedIn && !this.busy ? '' : 'disabled'}>Send request</button>
      </div>
      <div class="by-sub g-acctdlg__hint">Type their pilot name exactly (any capitals). They see your request and accept or decline it; a request nobody answers goes after 30 days.</div>`;
    let body: string;
    if (!signedIn) {
      body = `${section('Add a friend', add, 'is-disabled')}
        <div class="g-acctcode__warn g-friends__guest"><b>Sign in to add friends.</b> Friends are for pilot accounts: make one (no email, no password) or sign in, then add the pilots you play with.
          <div class="g-acct__btns"><button class="by-btn by-btn--sm by-btn--primary" data-fr="create">Create account</button><button class="by-btn by-btn--sm" data-fr="login">Sign in</button></div></div>`;
    } else if (!this.view) {
      body = `${section('Add a friend', add)}<div class="by-sub g-friends__loading">Loading your friends…</div>`;
    } else {
      const s = friendSections(this.view);
      // `cls` and `extra` (markup put after the name): issue #124's presence on a friend's row. An
      // empty `sub` leaves the tag out (issue #150: "friend" said nothing in a list titled Friends).
      const row = (f: Friend | { id: string; name: string }, sub: string, buttons: string, cls = '', extra = ''): string =>
        `<li class="g-friends__row ${cls}" data-friend="${esc(f.name)}"><span class="g-friends__name">${esc(f.name)}</span>${extra}${sub ? `<span class="by-sub g-friends__sub">${esc(sub)}</span>` : ''}<span class="g-friends__btns">${buttons}</span></li>`;
      const b = (act: string, id: string, text: string, title: string, cls = '', name = '', off = false): string =>
        `<button class="by-btn by-btn--sm ${cls}" data-fr="${act}" data-id="${esc(id)}" ${name ? `data-name="${esc(name)}"` : ''} title="${esc(title)}" aria-label="${esc(title)}" ${this.busy || off ? 'disabled' : ''}>${text}</button>`;
      const list = (items: string[], empty: string): string => (items.length ? `<ul class="g-friends__list">${items.join('')}</ul>` : `<div class="by-sub g-friends__empty">${empty}</div>`);
      const incoming = s.incoming.map((f) => row(f, 'wants to be friends', b('accept', f.id, 'Accept', `Accept ${f.name}'s request`, 'by-btn--primary') + b('decline', f.id, 'Decline', `Decline ${f.name}'s request (they cannot ask again for 7 days)`, 'by-btn--ghost')));
      const outgoing = s.outgoing.map((f) => row(f, 'request sent', b('cancel', f.id, 'Withdraw', `Withdraw your request to ${f.name}`, 'by-btn--ghost')));
      // Issue #124: friends with where they are, online first, friends in one party together.
      const presence = this.friends.presence;
      const friendRow = (f: Friend): string => {
        const armed = this.armed === f.id;
        const p = presence.get(f.id);
        const state = p?.[1] ?? 'offline';
        const where = `<span class="g-friends__presence is-${state}" data-presence="${state}"><span class="g-friends__dot" aria-hidden="true"></span>${esc(p ? presenceLabel(p) : 'Offline')}</span>`;
        const remove = b('remove', f.id, armed ? 'Remove?' : 'Remove', armed ? `Press again to remove ${f.name}` : `Remove ${f.name} from your friends`, armed ? 'by-btn--danger' : 'by-btn--ghost');
        // Issue #125: Join / Ask to join / Invite, as the friend's presence allows.
        const acts = friendActions(p, this.hooks.party?.() ?? null);
        const resting = (performance.now() - (this.invited.get(f.id) ?? -Infinity)) < INVITE_TARGET_GAP_MS;
        const joinArmed = this.armedJoin === f.id;
        let social = '';
        if (acts.join === 'party' || acts.join === 'room') social += b(acts.join === 'room' ? 'joinroom' : 'join', f.id, joinArmed ? 'Leave party?' : 'Join', joinArmed ? `Press again to leave your party and join ${f.name}` : acts.join === 'room' ? `Join ${f.name}'s lobby` : `Join ${f.name}'s party`, 'by-btn--primary', acts.room ?? '');
        else if (acts.join === 'ask') social += b('ask', f.id, resting ? 'Asked' : 'Ask to join', `Ask ${f.name}'s party leader to let you in`, '', '', resting);
        if (acts.invite) social += b('invite', f.id, resting ? 'Invited' : 'Invite', `Invite ${f.name} to your party`, '', '', resting);
        // Issue #35: their pilot card.
        if (this.hooks.viewPilot) social += b('profile', f.id, 'Profile', `View ${f.name}'s pilot page`, 'by-btn--ghost', f.name);
        // Issue #150: two lines, name + presence (+ "in your party") over the buttons.
        const sub = acts.together ? 'in your party' : '';
        return row(f, sub, social + remove, `g-friends__row--friend ${state === 'offline' ? 'is-offline' : 'is-online'}`, where);
      };
      const friends = friendGroups(s.friends, presence).map((g) =>
        g.party ? `<li class="g-friends__party" data-party="${esc(g.party)}"><div class="by-sub g-friends__partyhead">In one party</div><ul class="g-friends__list">${g.friends.map(friendRow).join('')}</ul></li>` : friendRow(g.friends[0]!),
      );
      const online = s.friends.filter((f) => presence.has(f.id)).length;
      const blocked = this.view.blocked.map((x) => row(x, 'blocked', b('unblock', x.id, 'Unblock', `Unblock ${x.name}`, 'by-btn--ghost', x.name)));
      const seg = <K extends keyof SocialSettings>(key: K, v: SocialSettings[K], text: string, title = ''): string =>
        `<button class="by-btn by-btn--sm ${this.view![key] === v ? 'is-active' : ''}" data-fr="${key}" data-id="${v}" aria-pressed="${this.view![key] === v}" ${title ? `title="${esc(title)}"` : ''} ${this.busy ? 'disabled' : ''}>${text}</button>`;
      const switchRow = (label: string, aria: string, buttons: string, hint = ''): string =>
        `<div class="g-friends__switch"><span class="g-friends__switchlabel">${label}</span><div class="g-friends__seg" role="group" aria-label="${aria}">${buttons}</div>${hint ? `<div class="by-sub g-acctdlg__hint">${hint}</div>` : ''}</div>`;
      body = [
        section('Add a friend', add),
        incoming.length ? section(`Requests <span class="g-friends__count">${incoming.length}</span>`, list(incoming, '')) : '',
        outgoing.length ? section('Sent', list(outgoing, '')) : '',
        section(`Friends <span class="g-friends__count">${s.friends.length}</span>${s.friends.length ? ` <span class="by-sub g-friends__online">${online} online</span>` : ''}`, list(friends, 'No friends yet — add the pilots you play with by name.')),
        blocked.length ? section('Blocked pilots', `${list(blocked, '')}<div class="by-sub g-acctdlg__hint">Pilots you blocked in a lobby while both signed in. Their friend requests never reach you.</div>`) : '',
        section(
          'Privacy',
          [
            switchRow('Who sees you online', 'Who sees you online', seg('showOnline', 'friends', 'Friends') + seg('showOnline', 'nobody', 'Appear offline', 'Your friends see you offline; you still see them'), this.view.showOnline === 'nobody' ? 'You appear offline: your friends see you offline. You still see where they are.' : ''),
            switchRow('Who can invite you to a party', 'Who can invite you to a party', seg('invites', 'friends', 'Friends') + seg('invites', 'nobody', 'Nobody'), 'A party link or code always works.'),
            switchRow('Who can send you requests', 'Who can send you friend requests', seg('requests', 'everyone', 'Everyone') + seg('requests', 'nobody', 'Nobody')),
          ].join(''),
        ),
      ].join('');
    }
    box.innerHTML = `<div class="by-modal__title">Friends</div>
      <div class="g-acctset g-friends__body">${body}
        <div class="g-acctdlg__status g-friends__status ${this.status.bad ? 'is-bad' : ''}" aria-live="polite">${esc(this.status.text)}</div>
      </div>
      <div class="by-modal__actions"><button class="by-btn" data-fr="close">Close</button></div>`;
    // Keep the focus in the panel (a re-render replaces the button just pressed), so Esc and Tab still work.
    const input = box.querySelector<HTMLInputElement>('[data-f="friend-name"]');
    if (focused && input) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    } else if (!this.view && signedIn) input?.focus();
    else if (!signedIn) box.querySelector<HTMLElement>('[data-fr="login"]')?.focus();
    else if (!box.contains(document.activeElement)) box.focus();
  }

  private say(text: string, bad = false): void {
    this.status = { text, bad };
    const el = this.box()?.querySelector<HTMLElement>('.g-friends__status');
    if (el) {
      el.textContent = text;
      el.classList.toggle('is-bad', bad);
    }
  }

  /** Run one API call: the panel is busy meanwhile; the answer's list is shown, a refusal said. → whether it went through. */
  private async run(call: () => Promise<FriendsResult>, okText: string | ((r: Extract<FriendsResult, { ok: true }>) => string)): Promise<boolean> {
    if (this.busy) return false;
    this.busy = true;
    const d = this.dialog;
    const r = await call().finally(() => (this.busy = false));
    if (this.dialog !== d || !d) return false;
    if (r.ok) {
      this.view = r.view;
      this.status = { text: typeof okText === 'function' ? okText(r) : okText, bad: false };
    } else {
      this.status = { text: r.message, bad: true };
      if (!this.friends.available) this.view = null; // signed out meanwhile
    }
    this.render();
    return r.ok;
  }

  private send(): void {
    const input = this.box()?.querySelector<HTMLInputElement>('[data-f="friend-name"]');
    const name = input?.value.trim() ?? '';
    if (!name) {
      this.say('Type the pilot name of the friend you want to add', true);
      input?.focus();
      return;
    }
    void this.run(
      () => this.friends.request(name),
      (r) => {
        if (input) input.value = '';
        const shown = r.view.friends.find((f) => f.name.toLowerCase() === name.toLowerCase())?.name ?? name;
        return r.result === 'accepted' ? `You and ${shown} are friends now.` : `Request sent to ${shown}.`;
      },
    );
  }

  private onAction(act: string, id: string, name: string): void {
    if (act !== 'remove') this.armed = null;
    if (act !== 'join' && act !== 'joinroom') this.armedJoin = null;
    const nameOf = (x: string): string => this.view?.friends.find((f) => f.id === x)?.name ?? this.view?.blocked.find((b) => b.id === x)?.name ?? 'that pilot';
    switch (act) {
      case 'close':
        return this.close();
      case 'create':
      case 'login':
        this.close();
        return this.hooks.signIn(act);
      case 'send':
        return this.send();
      case 'accept':
        void this.run(() => this.friends.answer(id, true), `You and ${nameOf(id)} are friends now.`);
        return;
      case 'decline':
        void this.run(() => this.friends.answer(id, false), `Declined ${nameOf(id)}'s request.`);
        return;
      case 'cancel':
        void this.run(() => this.friends.remove(id), `Request to ${nameOf(id)} withdrawn.`);
        return;
      case 'remove':
        if (this.armed !== id) {
          this.armed = id;
          this.render();
          return;
        }
        this.armed = null;
        void this.run(() => this.friends.remove(id), `${nameOf(id)} is no longer on your friends list.`);
        return;
      case 'unblock': {
        const who = name || nameOf(id);
        void this.run(() => this.friends.unblock({ id }), `${who} is unblocked.`).then((ok) => {
          if (ok) this.hooks.unblocked?.(who);
        });
        return;
      }
      case 'invite':
      case 'ask':
        if (act === 'ask') this.asking.add(id);
        else this.asking.delete(id);
        this.hooks[act]?.(id);
        return;
      case 'join':
      case 'joinroom':
        if (this.armedJoin !== id && this.hooks.leavesParty?.()) {
          this.armedJoin = id;
          this.render();
          return;
        }
        this.armedJoin = null;
        this.say(`Joining ${nameOf(id)}…`);
        if (act === 'joinroom') this.hooks.joinRoom?.(name);
        else this.hooks.joinFriend?.(id);
        return;
      case 'profile':
        this.hooks.viewPilot?.(name || nameOf(id));
        return;
      case 'requests':
        if (id === 'everyone' || id === 'nobody') void this.run(() => this.friends.setRequests(id), id === 'nobody' ? 'Nobody can send you friend requests now.' : 'Everyone can send you friend requests again.');
        return;
      case 'showOnline':
        if (id === 'friends' || id === 'nobody') void this.run(() => this.friends.setSettings({ showOnline: id }), id === 'nobody' ? 'You appear offline to your friends now.' : 'Your friends see you online again.');
        return;
      case 'invites':
        if (id === 'friends' || id === 'nobody') void this.run(() => this.friends.setSettings({ invites: id }), id === 'nobody' ? 'Nobody can invite you to a party now (a party link still works).' : 'Your friends can invite you to a party again.');
        return;
    }
  }
}
