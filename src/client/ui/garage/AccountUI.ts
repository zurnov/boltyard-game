// Pilot account UI in the garage (Stage 9): the account chip at the left of the top bar, its
// menu, the create / sign-in dialog, the pilot-code screen and the one-time nudge card on the
// hub. Shown only when the page's server has accounts (Account.enabled); otherwise nothing
// here renders. Logic and storage are in profile/account.ts.
// Uses data-acct (not data-action) so GarageUI's own click handler ignores these elements.

import type { Account } from '../../profile/account';
import { formatPilotCode, nameProblem, NAME_MAX } from '../../profile/account';
import * as M from '../../profile/model';
import { esc, fmt, h, type Overlays } from '../dom';
import { ageLineHtml, legalLinksHtml } from '../legal';

type Tab = 'create' | 'login';

export class AccountUI {
  /** The chip + its menu; GarageUI re-attaches it after each top-bar render. */
  readonly el: HTMLDivElement;
  private menuOpen = false;
  private dialog: HTMLDivElement | null = null;
  private shape = '';

  constructor(
    private readonly root: HTMLElement,
    private readonly account: Account,
    private readonly ui: Overlays,
    private readonly profileData: () => M.ProfileData,
    /** Something that changes the garage layout changed (signed in / out, nudge gone). */
    private readonly relayout: () => void,
  ) {
    this.el = h('div', 'g-acct');
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.menuOpen) {
        e.stopPropagation();
        this.closeMenu(true);
      }
    });
    // Clicks on any data-acct control in the garage (chip, menu, hub card).
    root.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-acct]');
      if (t) void this.onAction(t.dataset.acct!);
      else if (this.menuOpen && !this.el.contains(e.target as Node)) this.closeMenu();
    });
    account.onChange(() => this.update());
    this.update();
  }

  get visible(): boolean {
    return this.account.enabled;
  }

  /** Put the chip into the top bar's slot (called after every top-bar render). */
  mount(slot: HTMLElement | null): void {
    if (!slot || !this.visible) return;
    slot.replaceWith(this.el);
  }

  private update(): void {
    const a = this.account;
    const shape = `${a.enabled}|${a.hasAccount}|${a.signedIn}|${a.showNudge}`;
    this.renderChip();
    if (shape !== this.shape) {
      const first = !this.shape;
      this.shape = shape;
      if (!first) this.relayout();
    }
  }

  private stateLine(): { text: string; cls: string; long: string } {
    const a = this.account;
    switch (a.state) {
      case 'saved':
        return { text: 'Saved', cls: 'is-good', long: 'Your progress is saved to your pilot account.' };
      case 'saving':
        return { text: 'Saving…', cls: 'is-busy', long: 'Saving your progress to your pilot account…' };
      case 'offline':
        return { text: 'Offline', cls: 'is-warn', long: 'The server cannot be reached. Keep playing — your progress is kept in this browser and saved when the server is back.' };
      case 'signed-out':
        return { text: 'Signed out', cls: 'is-bad', long: 'This browser was signed out. Sign in again with your name and pilot code.' };
      default:
        return { text: 'This browser only', cls: 'is-dim', long: 'Progress is saved only in this browser. A pilot account keeps it on every device and address.' };
    }
  }

  private renderChip(): void {
    const a = this.account;
    if (!a.enabled) {
      this.el.replaceChildren();
      return;
    }
    const st = this.stateLine();
    const label = a.hasAccount ? a.name : 'Guest';
    // Issue #123: friend requests waiting for an answer show as a badge on the chip.
    const waiting = a.signedIn ? this.friendsWaiting() : 0;
    const tip = a.hasAccount ? `Pilot account · ${st.text}${waiting ? ` · ${waiting} friend request${waiting === 1 ? '' : 's'}` : ''}` : 'Guest — progress is saved only in this browser';
    this.el.innerHTML = `
      <button class="by-chip g-acct__chip" data-acct="menu" aria-haspopup="true" aria-expanded="${this.menuOpen}" ${this.menuOpen ? '' : `data-tip="${esc(tip)}"`}>
        ${waiting ? `<span class="g-acct__badge" aria-label="${waiting} friend request${waiting === 1 ? '' : 's'}">${waiting}</span>` : ''}
        <span class="g-acct__icon" aria-hidden="true">${a.hasAccount ? '◉' : '○'}</span>
        <span class="g-acct__text"><span class="g-acct__name">${esc(label)}</span><span class="g-acct__state ${st.cls}">${esc(st.text)}</span></span>
        <span class="g-acct__caret" aria-hidden="true">▾</span>
      </button>
      ${this.menuOpen ? this.menuHtml() : ''}`;
  }

  private menuHtml(): string {
    const a = this.account;
    const st = this.stateLine();
    if (!a.hasAccount) {
      return `<div class="by-panel g-acct__menu" role="menu" aria-label="Pilot account">
        <div class="by-panel__title">Guest</div>
        <p class="g-acct__long">${esc(st.long)}</p>
        <div class="g-acct__btns">
          <button class="by-btn by-btn--primary" role="menuitem" data-acct="create">Create account</button>
          <button class="by-btn" role="menuitem" data-acct="login">Sign in</button>
        </div>
        ${this.friendsButton(false)}
      </div>`;
    }
    if (!a.signedIn) {
      return `<div class="by-panel g-acct__menu" role="menu" aria-label="Pilot account">
        <div class="by-panel__title">${esc(a.name)}</div>
        <p class="g-acct__long">${esc(st.long)}</p>
        <div class="g-acct__btns">
          <button class="by-btn by-btn--primary" role="menuitem" data-acct="login">Sign in again</button>
          <button class="by-btn by-btn--ghost" role="menuitem" data-acct="logout">Sign out</button>
        </div>
        ${this.friendsButton(false)}
      </div>`;
    }
    return `<div class="by-panel g-acct__menu" role="menu" aria-label="Pilot account">
      <div class="by-panel__title">${esc(a.name)}</div>
      <p class="g-acct__long"><span class="g-acct__state ${st.cls}">${esc(st.text)}</span> ${esc(st.long)}</p>
      ${a.storedCode ? '<p class="g-acct__long g-acct__legacy">This browser still remembers your pilot code from an older version. Open <b>Account</b> to see it once and write it down — then it is forgotten here.</p>' : ''}
      <div class="g-acct__btns">
        ${this.friendsButton(true)}
        <button class="by-btn" role="menuitem" data-acct="settings">Account</button>
        <button class="by-btn by-btn--ghost" role="menuitem" data-acct="logout">Sign out</button>
      </div>
    </div>`;
  }

  /** Issue #123: Friends in the menu; for a guest (or a signed-out browser) it opens the panel disabled, with the sign-in hint. */
  private friendsButton(signedIn: boolean): string {
    if (!this.openFriends) return '';
    const n = signedIn ? this.friendsWaiting() : 0;
    const count = n ? ` <span class="g-friends__count" aria-label="${n} waiting">${n}</span>` : '';
    const btn = `<button class="by-btn ${signedIn ? '' : 'by-btn--sm by-btn--ghost is-guest'}" role="menuitem" data-acct="friends" ${signedIn ? '' : 'data-tip="Sign in to add friends"'}>Friends${count}</button>`;
    return signedIn ? btn : `<div class="g-acct__btns">${btn}</div>`;
  }

  /** Issue #123: the Friends panel (FriendsUI) and how many requests wait for an answer, given by Game once it exists. */
  private openFriends: (() => void) | null = null;
  private friendsWaiting: () => number = () => 0;

  setFriends(open: () => void, waiting: () => number): void {
    this.openFriends = open;
    this.friendsWaiting = waiting;
    this.renderChip();
  }

  /** The number of waiting friend requests changed: redraw the chip's badge and the menu. */
  friendsChanged(): void {
    this.renderChip();
  }

  /** The one-time hub card for guests on a server with accounts ('' = none). */
  nudgeHtml(): string {
    if (!this.account.showNudge) return '';
    return `<section class="by-panel g-left g-left--narrow g-acctnudge">
      <div class="by-panel__title">Keep your progress <button class="by-btn by-btn--icon by-btn--sm by-btn--ghost g-dismiss" data-acct="nudge-off" data-tip="Hide this card" aria-label="Hide this card">✕</button></div>
      <div class="by-sub">Right now your robots and credits live only in this browser. A pilot account on this server keeps them on every device — no email, no password.</div>
      <div class="g-acct__btns"><button class="by-btn by-btn--sm by-btn--primary" data-acct="create">Create account</button><button class="by-btn by-btn--sm" data-acct="login">Sign in</button></div>
    </section>`;
  }

  private openMenu(): void {
    this.menuOpen = true;
    this.ui.hideTip();
    this.renderChip();
    this.el.querySelector<HTMLElement>('.g-acct__menu [data-acct]')?.focus();
  }

  private closeMenu(focusChip = false): void {
    if (!this.menuOpen) return;
    this.menuOpen = false;
    this.renderChip();
    if (focusChip) this.el.querySelector<HTMLElement>('.g-acct__chip')?.focus();
  }

  private async onAction(act: string): Promise<void> {
    switch (act) {
      case 'menu':
        if (this.menuOpen) this.closeMenu();
        else this.openMenu();
        return;
      case 'create':
      case 'login':
        this.closeMenu();
        this.openDialog(act);
        return;
      case 'settings':
        this.closeMenu();
        this.openSettings();
        return;
      case 'friends':
        this.closeMenu();
        this.openFriends?.();
        return;
      case 'logout':
        this.closeMenu();
        await this.confirmLogout();
        return;
      case 'nudge-off':
        this.account.dismissNudge();
        return;
    }
  }

  // ---------------------------------------------------------------- dialogs

  private closeDialog(): void {
    this.dialog?.remove();
    this.dialog = null;
    this.el.querySelector<HTMLElement>('.g-acct__chip')?.focus();
  }

  private modal(inner: string, cls = ''): HTMLDivElement {
    this.closeDialog();
    this.ui.hideTip();
    const m = h('div', 'by-modal g-modal g-acctdlg');
    m.innerHTML = `<div class="by-modal__box g-acctdlg__box ${cls}" role="dialog" aria-modal="true">${inner}</div>`;
    m.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        this.closeDialog();
      }
    });
    m.addEventListener('click', (e) => {
      if (e.target === m) this.closeDialog();
    });
    this.root.appendChild(m);
    this.dialog = m;
    return m;
  }

  openDialog(tab: Tab): void {
    const a = this.account;
    const p = this.profileData();
    const progress = `level ${M.playerLevel(p)}, ${fmt(p.credits)} credits, ${p.stats.battles} battle${p.stats.battles === 1 ? '' : 's'}`;
    const field = (id: string, label: string, attrs: string, hint = ''): string => `
      <label class="g-acctdlg__field">
        <span class="by-sub">${label}</span>
        <input class="by-input" data-f="${id}" ${attrs} spellcheck="false" autocomplete="off" />
        <span class="g-acctdlg__err" data-err="${id}" aria-live="polite"></span>
        ${hint ? `<span class="by-sub g-acctdlg__hint">${hint}</span>` : ''}
      </label>`;
    // Accounts live on the server that served this page: show which one (read-only).
    const server = field('server', 'Server', `readonly tabindex="-1" aria-label="Server" value="${esc(window.location.host)}"`, 'The server you opened the game from — your account lives here.');
    const body =
      server +
      (tab === 'create'
        ? `${field('name', 'Pilot name', `maxlength="${NAME_MAX}" aria-label="Pilot name" value="${esc(p.name === 'Pilot' ? '' : p.name)}"`, `3–${NAME_MAX} letters or digits. Your name in online battles; you sign in with it.`)}
           ${a.needsJoinCode ? field('join', 'Join code', `maxlength="64" aria-label="Join code" value="${esc(a.rememberedJoinCode)}"`, 'The code whoever runs the server gave you.') : ''}
           <div class="by-sub g-acctdlg__note">This browser's progress (${esc(progress)}) becomes the account's start — nothing is lost. You get a <b>pilot code</b> to sign in on other devices.</div>
           <div class="by-sub g-acctdlg__age">${ageLineHtml()}</div>`
        : `${field('name', 'Pilot name', `maxlength="${NAME_MAX + 8}" aria-label="Pilot name"`)}
           ${field('code', 'Pilot code', 'maxlength="20" aria-label="Pilot code" placeholder="XXXX-XXXX-XXXX" autocapitalize="characters"')}
           <div class="by-sub g-acctdlg__note">${a.hasAccount ? 'Your account\'s progress is loaded from the server.' : 'Your account\'s progress replaces what is in this browser now. This browser\'s guest progress is kept aside and comes back when you sign out.'}</div>`);
    const m = this.modal(`
      <div class="by-tabs by-tabs--sub g-acctdlg__tabs" role="tablist">
        <button class="by-tab ${tab === 'create' ? 'is-active' : ''}" role="tab" aria-selected="${tab === 'create'}" data-tab="create">Create account</button>
        <button class="by-tab ${tab === 'login' ? 'is-active' : ''}" role="tab" aria-selected="${tab === 'login'}" data-tab="login">Sign in</button>
      </div>
      <form class="g-acctdlg__form" novalidate>
        ${body}
        <div class="g-acctdlg__status" aria-live="polite"></div>
        <div class="by-sub g-legal">${legalLinksHtml()}</div>
        <div class="by-modal__actions">
          <button type="button" class="by-btn by-btn--ghost" data-dlg="cancel">Cancel</button>
          <button type="submit" class="by-btn by-btn--primary" data-dlg="ok">${tab === 'create' ? 'Create account' : 'Sign in'}</button>
        </div>
      </form>`);
    const q = <T extends HTMLElement>(s: string): T | null => m.querySelector<T>(s);
    const name = q<HTMLInputElement>('[data-f="name"]')!;
    const code = q<HTMLInputElement>('[data-f="code"]');
    const join = q<HTMLInputElement>('[data-f="join"]');
    const status = q<HTMLDivElement>('.g-acctdlg__status')!;
    const ok = q<HTMLButtonElement>('[data-dlg="ok"]')!;
    const setErr = (id: string, msg: string): void => {
      const e = q<HTMLElement>(`[data-err="${id}"]`);
      if (e) e.textContent = msg;
      q<HTMLInputElement>(`[data-f="${id}"]`)?.classList.toggle('is-bad', !!msg);
    };
    m.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => b.addEventListener('click', () => this.openDialog(b.dataset.tab as Tab)));
    q('[data-dlg="cancel"]')!.addEventListener('click', () => this.closeDialog());
    if (tab === 'create') name.addEventListener('input', () => setErr('name', name.value.trim() ? (nameProblem(name.value) ?? '') : ''));
    code?.addEventListener('input', () => {
      const raw = code.value.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 12);
      const pretty = raw.replace(/(.{4})(?=.)/g, '$1-');
      if (pretty !== code.value) code.value = pretty;
      setErr('code', raw.length === 12 && !formatPilotCode(raw) ? 'Pilot codes use no 0, O, 1 or I' : '');
    });
    q<HTMLFormElement>('form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      void submit();
    });
    const submit = async (): Promise<void> => {
      status.textContent = '';
      status.classList.remove('is-bad');
      if (tab === 'create') {
        const problem = nameProblem(name.value);
        setErr('name', problem ?? '');
        if (problem) return name.focus();
        if (join && !join.value.trim()) {
          setErr('join', 'This server needs its join code');
          return join.focus();
        }
      } else {
        if (!name.value.trim()) {
          setErr('name', 'Enter your pilot name');
          return name.focus();
        }
        if (!formatPilotCode(code!.value)) {
          setErr('code', 'A pilot code is 12 letters and digits, like ABCD-EFGH-JKLM');
          return code!.focus();
        }
      }
      ok.disabled = true;
      status.textContent = tab === 'create' ? 'Creating your account…' : 'Signing in…';
      const r = tab === 'create' ? await a.create(name.value, join?.value ?? '') : await a.login(name.value, code!.value);
      if (this.dialog !== m) return;
      ok.disabled = false;
      if (r.ok) {
        if (tab === 'create') this.showCode('created');
        else {
          this.closeDialog();
          this.ui.toast(`Signed in as ${esc(a.name)} — progress loaded from your account`, 'good', 3500);
        }
        return;
      }
      status.textContent = r.message;
      status.classList.add('is-bad');
      const target = r.field === 'name' ? name : r.field === 'code' ? code : r.field === 'joinCode' ? join : null;
      if (r.field === 'joinCode' && join) {
        setErr('join', r.message);
        join.select();
      } else if (target) setErr(target.dataset.f!, r.message);
      target?.focus();
    };
    (tab === 'create' ? name : name.value ? code! : name).focus();
  }

  /**
   * The pilot code, shown once (issue #33: it is not kept in the browser): right after creating the
   * account, after making a new one, or a code an older build stored (then forgotten here).
   */
  showCode(kind: 'created' | 'new' | 'legacy'): void {
    const a = this.account;
    const title = kind === 'created' ? 'Account created' : kind === 'new' ? 'Your new pilot code' : 'Your pilot code';
    const note =
      kind === 'legacy'
        ? 'This browser stops remembering it once you close this. Keep it private: anyone with it can play as you.'
        : `It is shown only now — this browser does not keep it. ${kind === 'new' ? 'Your old code no longer works and every other device was signed out. ' : ''}If you lose it, whoever runs the server can make you a new one.`;
    const m = this.modal(
      `<div class="by-modal__title">${title}</div>
      <div class="g-acctcode__who by-sub">Pilot name: <b>${esc(a.name)}</b></div>
      <div class="g-acctcode" aria-label="Pilot code">
        <input class="g-acctcode__value" readonly value="${esc(a.pilotCode)}" aria-label="Pilot code" />
        <button class="by-btn" data-dlg="copy">Copy</button>
      </div>
      <div class="g-acctcode__warn"><b>Write this down</b> — you need your name and this code to sign in on another device or browser. ${note}</div>
      <div class="by-modal__actions"><button class="by-btn by-btn--primary" data-dlg="done">I wrote it down</button></div>`,
      'g-acctcode__box',
    );
    // Seen: not shown again (and a code an older build stored is forgotten), however the box is closed.
    if (kind === 'legacy') a.forgetStoredCode();
    else a.forgetFreshCode();
    const input = m.querySelector<HTMLInputElement>('.g-acctcode__value')!;
    const copy = m.querySelector<HTMLButtonElement>('[data-dlg="copy"]')!;
    copy.addEventListener('click', () => {
      void copyText(input).then((done) => {
        copy.textContent = done ? 'Copied' : 'Select + copy';
        if (!done) input.select();
      });
    });
    input.addEventListener('focus', () => input.select());
    m.querySelector('[data-dlg="done"]')!.addEventListener('click', () => this.closeDialog());
    m.querySelector<HTMLElement>('[data-dlg="done"]')!.focus();
  }

  private async confirmLogout(): Promise<void> {
    const a = this.account;
    const saved = await a.flush();
    const back = a.hasGuestSave ? 'its guest progress from before you signed in' : 'a fresh guest profile';
    const yes = await this.ui.confirm({
      title: 'Sign out?',
      body: `Your progress stays on the server. To sign in again you need your name <b>${esc(a.name)}</b> and your pilot code ${
        a.pilotCode ? `<b class="g-acct__codeinline">${esc(a.pilotCode)}</b>` : '(this browser does not keep it — if you lost it, ask whoever runs the server for a new one; within 15 minutes of signing in you can also make one under <b>Account</b>)'
      }.<br/><br/>This browser goes back to ${back}.${
        saved ? '' : '<br/><br/><b class="g-bad">Some progress has not reached the server yet (it cannot be reached). It is lost if you sign out now.</b>'
      }`,
      ok: 'Sign out',
      danger: !saved,
    });
    if (!yes) return;
    await a.logout();
    this.ui.toast('Signed out — playing as a guest in this browser', 'info', 3000);
  }

  // ---------------------------------------------------------------- account settings (issue #33)

  /** The Account panel: change name, new pilot code, sign out all devices, download my data, delete. */
  openSettings(status = '', bad = false): void {
    const a = this.account;
    if (!a.signedIn) return;
    const section = (title: string, body: string, cls = ''): string => `<section class="g-acctset__sec ${cls}"><div class="g-acctset__head">${title}</div>${body}</section>`;
    const field = (id: string, label: string, attrs: string, hint = ''): string => `
      <label class="g-acctdlg__field">
        <span class="by-sub">${label}</span>
        <input class="by-input" data-f="${id}" ${attrs} spellcheck="false" autocomplete="off" />
        <span class="g-acctdlg__err" data-err="${id}" aria-live="polite"></span>
        ${hint ? `<span class="by-sub g-acctdlg__hint">${hint}</span>` : ''}
      </label>`;
    const legacy = a.storedCode
      ? `<div class="g-acctcode__warn g-acctset__legacy">This browser still remembers your pilot code from an older version of the game. It now keeps only your sign-in. <button class="by-btn by-btn--sm" data-set="legacy">Show it once</button></div>`
      : '';
    const m = this.modal(
      `<div class="by-modal__title">Account</div>
      <div class="by-sub g-acctset__who">Pilot <b>${esc(a.name)}</b> on ${esc(window.location.host)}</div>
      <div class="g-acctset">
        ${legacy}
        ${field('code', 'Current pilot code', 'maxlength="20" aria-label="Current pilot code" placeholder="XXXX-XXXX-XXXX" autocapitalize="characters"', 'Needed to change your name or make a new code — unless you signed in on this browser in the last 15 minutes.')}
        ${section('Pilot name', `<div class="g-acctset__row">${field('name', 'New name', `maxlength="${NAME_MAX}" aria-label="New pilot name" value="${esc(a.name)}"`)}<button class="by-btn" data-set="rename">Change name</button></div><div class="by-sub g-acctdlg__hint">Once every 30 days. Your old name stays reserved for you for 30 days.</div>`)}
        ${section('Pilot code', `<div class="g-acctset__row"><div class="by-sub">A new code replaces the old one at once; every other device is signed out.</div><button class="by-btn" data-set="newcode">New pilot code</button></div>`)}
        ${section('Devices', `<div class="g-acctset__row"><div class="by-sub">Signs out every browser signed in to this account, this one too.</div><button class="by-btn" data-set="logoutall">Sign out all devices</button></div>`)}
        ${section('Your data', `<div class="g-acctset__row"><div class="by-sub">A file (JSON) with everything this server keeps about your account. <a href="/privacy" target="_blank" rel="noopener">Privacy notice</a></div><button class="by-btn" data-set="export">Download my data</button></div>`)}
        ${section(
          'Delete account',
          `${field('confirm', 'Type your pilot name to confirm', `maxlength="${NAME_MAX + 8}" aria-label="Type your pilot name to confirm"`)}<div class="g-acctset__row"><div class="by-sub">Signs out every device at once. The operator can undo it for 7 days; then it is removed for good. This browser goes back to guest progress.</div><button class="by-btn by-btn--danger" data-set="delete">Delete account</button></div>`,
          'g-acctset__sec--danger',
        )}
        <div class="g-acctdlg__status g-acctset__status ${bad ? 'is-bad' : ''}" aria-live="polite">${esc(status)}</div>
      </div>
      <div class="by-modal__actions"><button class="by-btn by-btn--primary" data-dlg="done">Close</button></div>`,
      'g-acctset__box',
    );
    const q = <T extends HTMLElement>(s: string): T => m.querySelector<T>(s)!;
    const code = q<HTMLInputElement>('[data-f="code"]');
    const name = q<HTMLInputElement>('[data-f="name"]');
    const confirmName = q<HTMLInputElement>('[data-f="confirm"]');
    const statusEl = q<HTMLDivElement>('.g-acctset__status');
    const setErr = (id: string, msg: string): void => {
      const e = m.querySelector<HTMLElement>(`[data-err="${id}"]`);
      if (e) e.textContent = msg;
      m.querySelector<HTMLInputElement>(`[data-f="${id}"]`)?.classList.toggle('is-bad', !!msg);
    };
    const say = (msg: string, isBad = false): void => {
      statusEl.textContent = msg;
      statusEl.classList.toggle('is-bad', isBad);
    };
    code.addEventListener('input', () => {
      const raw = code.value.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 12);
      const pretty = raw.replace(/(.{4})(?=.)/g, '$1-');
      if (pretty !== code.value) code.value = pretty;
      setErr('code', raw.length === 12 && !formatPilotCode(raw) ? 'Pilot codes use no 0, O, 1 or I' : '');
    });
    name.addEventListener('input', () => setErr('name', name.value.trim() ? (nameProblem(name.value) ?? '') : ''));
    q('[data-dlg="done"]').addEventListener('click', () => this.closeDialog());
    const refused = (r: { message: string; field?: string }): void => {
      say(r.message, true);
      if (r.field === 'code') {
        setErr('code', r.message);
        code.focus();
      } else if (r.field === 'name') {
        setErr('name', r.message);
        name.focus();
      } else if (r.field === 'confirm') {
        setErr('confirm', r.message);
        confirmName.focus();
      }
    };
    const busy = async <T>(btn: HTMLButtonElement, text: string, run: () => Promise<T>): Promise<T | null> => {
      if (btn.disabled) return null;
      for (const id of ['code', 'name', 'confirm']) setErr(id, '');
      btn.disabled = true;
      say(text);
      try {
        return await run();
      } finally {
        btn.disabled = false;
      }
    };
    m.querySelectorAll<HTMLButtonElement>('[data-set]').forEach((btn) =>
      btn.addEventListener('click', () => {
        void (async () => {
          switch (btn.dataset.set) {
            case 'legacy':
              this.showCode('legacy');
              return;
            case 'rename': {
              const r = await busy(btn, 'Changing your name…', () => a.rename(name.value, code.value));
              if (!r || this.dialog !== m) return;
              if (!r.ok) return refused(r);
              this.ui.toast(`Your pilot name is now ${esc(a.name)}`, 'good', 3500);
              return this.openSettings(`Your pilot name is now ${a.name}.`);
            }
            case 'newcode': {
              const r = await busy(btn, 'Making a new pilot code…', () => a.regenerateCode(code.value));
              if (!r || this.dialog !== m) return;
              if (!r.ok) return refused(r);
              return this.showCode('new');
            }
            case 'logoutall': {
              this.closeDialog();
              const yes = await this.ui.confirm({ title: 'Sign out all devices?', body: `Every browser signed in to <b>${esc(a.name)}</b> is signed out, this one too. Your progress stays on the server; sign in again with your name and pilot code.`, ok: 'Sign out all' });
              if (!yes) return this.openSettings();
              const r = await a.logoutAll();
              if (!r.ok) return this.openSettings(r.message, true);
              this.ui.toast('Signed out on every device — playing as a guest in this browser', 'info', 3500);
              return;
            }
            case 'export': {
              const r = await busy(btn, 'Getting your data…', () => a.exportData());
              if (!r || this.dialog !== m) return;
              if (!r.ok) return refused(r);
              saveFile(r.filename, r.json);
              return say(`Saved ${r.filename}`);
            }
            case 'delete': {
              if (!confirmName.value.trim()) {
                setErr('confirm', 'Type your pilot name to confirm');
                return confirmName.focus();
              }
              const r = await busy(btn, 'Deleting your account…', () => a.deleteAccount(confirmName.value));
              if (!r || this.dialog !== m) return;
              if (!r.ok) return refused(r);
              this.closeDialog();
              this.ui.toast('Your account is deleted and every device is signed out — playing as a guest in this browser', 'info', 5000);
              return;
            }
          }
        })();
      }),
    );
    (a.storedCode ? q<HTMLElement>('[data-set="legacy"]') : code).focus();
  }
}

/** Hand the player a file to save (a Blob URL on a download link: no inline script, nothing for the page's CSP to refuse). */
function saveFile(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Copy to the clipboard. Plain-HTTP pages (the friends' server) have no Clipboard API: fall back to a selection + execCommand. */
async function copyText(input: HTMLInputElement): Promise<boolean> {
  try {
    if (window.isSecureContext && navigator.clipboard) {
      await navigator.clipboard.writeText(input.value);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    input.focus();
    input.select();
    return document.execCommand('copy');
  } catch {
    return false;
  }
}
