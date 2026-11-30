import { SETUP_GUIDE_ABOUT } from '@wingbeat/core/settings';
import { escapeHtml } from './html';
import { statusChip } from './status';

/**
 * First-run setup checklist (#4), shown to admins as settings' "Get started" page (and the
 * page settings opens on) while a required step (basics, aircraft/pilots, trackers) is left
 * and it hasn't been dismissed (tenant setting `setup_dismissed`); re-openable from the
 * General page.
 * The dashboard already opens settings when there are no trackers, so a new instance's
 * first admin lands on it. Each step only links to the existing settings page or view
 * that does the work, in the order that matters (aircraft/pilots before trackers, trackers
 * assigned before importing history), with a done/optional chip computed from live data.
 * The steps and when they show are core's (setupSteps in @wingbeat/core/settings).
 *
 * Include setupGuideMarkup() as the "setup" settings page's body, setupGuideAdminRowMarkup()
 * on the General page, setupGuideStyles() with the settings styles, and setupGuideScript()
 * inside settingsModalScript() (it uses _settingsShowPage, _settingsSetPageAvailable,
 * trackerList, aircraftList and pilotList from there).
 */

export function setupGuideMarkup(): string {
  return `
            <section class="settings-section setup-guide" id="settings-section-setup">
              <p class="settings-section-desc">${escapeHtml(SETUP_GUIDE_ABOUT)}</p>
              <ol class="settings-card setup-guide-steps" id="settings-setup-steps"></ol>
              <div class="settings-page-actions">
                <button id="settings-setup-dismiss" class="btn-secondary">Hide checklist</button>
              </div>
            </section>`;
}

export function setupGuideAdminRowMarkup(): string {
  return `
              <div class="settings-row">
                <div class="settings-row-info">
                  <span class="settings-row-title">Setup checklist</span>
                  <span class="settings-row-desc">The first-run steps for a new instance</span>
                </div>
                <button class="btn-secondary" id="settings-setup-show">Show</button>
              </div>`;
}

export function setupGuideStyles(): string {
  return `
    .setup-guide-steps {
      list-style: none;
      margin: 0;
      counter-reset: setup-step;
    }

    /* A row of its .settings-card: the card draws the hairline between steps. */
    .setup-guide-step {
      counter-increment: setup-step;
      display: flex;
      align-items: flex-start;
      gap: var(--space-3);
      padding: var(--space-4) 0;
    }

    .setup-guide-step::before {
      content: counter(setup-step);
      flex: none;
      width: 1.4rem;
      height: 1.4rem;
      border-radius: 50%;
      background: var(--surface-2);
      color: var(--text-secondary);
      font-size: 0.75rem;
      font-weight: var(--weight-bold);
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .setup-guide-step-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 0.15rem; }
    .setup-guide-step-head { display: flex; align-items: center; gap: 0.4rem; flex-wrap: wrap; }
    .setup-guide-step-title { font-size: var(--size-md); font-weight: var(--weight-semibold); color: var(--text-primary); }
    .setup-guide-step .settings-action-btn { flex: none; align-self: center; }
  `;
}

export function setupGuideScript(): string {
  const chips = {
    done: statusChip('Done', 'ok'),
    todo: statusChip('To do', 'warn'),
    optional: statusChip('Optional', 'neutral'),
  };
  return `
    // ── First-run setup checklist (#4) ────────────────────────────────────────

    const _sgChips = ${JSON.stringify(chips)};

    // A step's add form on its page: opened when there's nothing there yet.
    const _sgAddForms = { aircraft: 'settings-add-aircraft', pilots: 'settings-add-pilot', trackers: 'settings-add-tracker', users: 'settings-invite-form' };

    // A step's button: the settings page that does the work, with its add form open.
    function _sgGo(step) {
      _settingsShowPage(step.page);
      const d = step.add && document.getElementById(_sgAddForms[step.page]);
      if (d) { d.open = true; d.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
    }

    // Shows or hides the checklist's page (and its sidebar link).
    function _sgShow(show) {
      _settingsSetPageAvailable('setup', show);
    }

    async function renderSetupGuide(force) {
      if (_settingsUser?.role !== 'admin') { _sgShow(false); return; }

      // Each read on its own: one that fails counts as nothing there.
      const orNull = (p) => p.catch(() => null);
      const [settings, regions, namedPoints, users, invites, webhooks] = await Promise.all([
        orNull(fetchSettings()),
        orNull(fetchRegions()),
        orNull(fetchNamedPoints()),
        orNull(fetchUsers()),
        orNull(fetchInvites()),
        orNull(fetchWebhooks()),
      ]);
      const steps = setupSteps({
        settings,
        trackers: trackerList || [],
        aircraft: aircraftList.length,
        pilots: pilotList.length,
        places: (regions?.features?.length ?? 0) + (namedPoints?.features?.length ?? 0),
        users: users?.users?.length ?? 0,
        invites: invites?.invites?.length ?? 0,
        webhooks: webhooks?.webhooks?.length ?? 0,
      }, force);
      if (!steps) { _sgShow(false); return; }

      const list = document.getElementById('settings-setup-steps');
      list.innerHTML = '';
      for (const s of steps) {
        const li = document.createElement('li');
        li.className = 'setup-guide-step';
        const body = document.createElement('div');
        body.className = 'setup-guide-step-body';
        const head = document.createElement('div');
        head.className = 'setup-guide-step-head';
        const title = document.createElement('span');
        title.className = 'setup-guide-step-title';
        title.textContent = s.title;
        head.appendChild(title);
        head.insertAdjacentHTML('beforeend', _sgChips[s.state]);
        const desc = document.createElement('span');
        desc.className = 'settings-row-desc';
        desc.textContent = s.desc;
        body.appendChild(head);
        body.appendChild(desc);
        const btn = document.createElement('button');
        btn.className = 'settings-action-btn';
        // Show: a list to work in; Open: a page of fields.
        btn.textContent = ['general', 'map-content', 'notifications'].includes(s.page) ? 'Open' : 'Show';
        btn.addEventListener('click', () => _sgGo(s));
        li.appendChild(body);
        li.appendChild(btn);
        list.appendChild(li);
      }
      _sgShow(true);
    }

    async function _sgSetDismissed(dismissed) {
      try { await patchSettings(setupDismissRequest(dismissed)); } catch (_) {}
    }

    document.getElementById('settings-setup-dismiss').addEventListener('click', async () => {
      _sgShow(false);
      await _sgSetDismissed(true);
    });

    document.getElementById('settings-setup-show').addEventListener('click', async () => {
      await _sgSetDismissed(false);
      await renderSetupGuide(true);
      _settingsShowPage('setup');
    });
  `;
}
