// Moved out of index.js unchanged (see docs/CODEMAP.md).
import { defaultWorldId } from './clock.mjs';
import { applyNudge, applyTools } from './expiry.mjs';
import { exitsCache, renderAllExits } from './footer.mjs';
import { DEFAULTS, DEFAULT_NUDGE, applyChatState, ctx, isOn, refreshSaveName, saveWorld, setEnabled, settings } from './index.js';
import { fillWorlds, openMapWindow, openWorldFolder, testConnection } from './mapwindow.mjs';
import { callTimeoutSeconds } from './dig.mjs';
import { applyFacts } from './scene.mjs';
import { renderPatchCards } from './waits.mjs';
import { sharedLoadedFrom, sharedUrl } from './shared.mjs';

function addSettingsPanel() {
    const html = `
<div class="worldscrawl_settings">
  <div class="inline-drawer">
    <div class="inline-drawer-toggle inline-drawer-header"><b>WorldScrawl</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div>
    <div class="inline-drawer-content">
      <label class="checkbox_label"><input id="worldscrawl_enabled" type="checkbox"> <b>Enabled in this chat</b></label>
      <label class="checkbox_label"><input id="worldscrawl_enable_new" type="checkbox"> Enable in new chats</label>
      <div class="flex-container"><div id="worldscrawl_open_map" class="menu_button" title="Opens the WorldScrawl window in a new tab; it follows this chat live" style="white-space:nowrap;width:auto;padding:4px 12px;">Open WorldScrawl GUI</div></div>
      <label for="worldscrawl_url">Map server URL (leave empty to use the WorldScrawl plugin built into SillyTavern)</label>
      <input id="worldscrawl_url" class="text_pole" type="text" placeholder="(SillyTavern plugin)">
      <div class="flex-container"><div id="worldscrawl_test" class="menu_button" style="white-space:nowrap;width:auto;padding:4px 12px;">Test connection</div></div>
      <small id="worldscrawl_status"></small>
      <label for="worldscrawl_who">Who moves (used in move messages and notes to the model; macros like {{user}} work)</label>
      <input id="worldscrawl_who" class="text_pole" type="text" placeholder="{{user}}">
      <label for="worldscrawl_world">World for new chats</label>
      <div class="flex-container"><select id="worldscrawl_world" class="text_pole flex1"><option value="">(server default)</option></select>
        <div id="worldscrawl_open_world" class="menu_button" title="Open this world's folder">Open</div></div>
      <div class="flex-container"><div id="worldscrawl_open_folder" class="menu_button" style="white-space:nowrap;width:auto;padding:4px 12px;">Open worlds folder</div></div>
      <label for="worldscrawl_save_name">Save this chat's world as</label>
      <input id="worldscrawl_save_name" class="text_pole" type="text" placeholder="">
      <label class="checkbox_label"><input id="worldscrawl_save_knowledge" type="checkbox"> Include this chat's discoveries</label>
      <small>New chats on this world start where you are and already know the places and doors you've found. If it's off, new chats start fresh.</small>
      <div class="flex-container"><div id="worldscrawl_save" class="menu_button">Save world</div></div>
      <label class="checkbox_label"><input id="worldscrawl_save_switch" type="checkbox" checked> Switch this chat to the saved world</label>
      <label class="checkbox_label"><input id="worldscrawl_show_exits" type="checkbox"> Show exits footer</label>
      <div>Map changes</div>
      <label class="checkbox_label"><input id="worldscrawl_auto_keep" type="checkbox"> Approve map changes without asking (skip the Approve / Discard card)</label>
      <label class="checkbox_label"><input id="worldscrawl_flag_tags" type="checkbox"> Let the after-reply check propose map changes</label>
      <small>On: the after-reply tracker may propose place updates. Off: it does not. A pasted [ws_flag] tag still applies.</small>
      <label class="checkbox_label"><input id="worldscrawl_flag_npcs" type="checkbox"> Let the after-reply check propose NPC changes</label>
      <small>On: the after-reply tracker may propose person updates. Off: it does not. [ws_npc] tags in story replies are removed and ignored; person changes come from the after-reply tracker.</small>
      <label for="worldscrawl_tracker_retry">When the after-reply check can't read its answer</label>
      <div class="flex-container"><select id="worldscrawl_tracker_retry" class="text_pole flex1"><option value="ask">Ask (Retry button)</option><option value="auto">Retry automatically</option></select>
        <label for="worldscrawl_tracker_retry_count" style="white-space:nowrap;align-self:center;">Retries: 1-3</label>
        <input id="worldscrawl_tracker_retry_count" class="text_pole" type="number" min="1" max="3" step="1" style="width:4em;"></div>
      <label for="worldscrawl_call_timeout">Model call timeout (seconds)</label>
      <input id="worldscrawl_call_timeout" class="text_pole" type="number" min="15" max="3600" step="1" style="width:6em;">
      <small>How long Remember, the after-reply check, the appearance rewrites and the place text rebuild wait for a slow model before they say it timed out (default 180, at least 15). The Retry with no timeout button ignores it.</small>
      <label class="checkbox_label"><input id="worldscrawl_narrate_expiries" type="checkbox"> Narrate expiries (when a temporary place runs out with the party inside, pick where they end up, then the narrator tells it)</label>
      <label class="checkbox_label"><input id="worldscrawl_weather_numbers" type="checkbox"> Weather numbers to the narrator (off: the narrator gets words like &quot;a warm, humid evening&quot;; on: the temperature and humidity numbers too)</label>
      <label class="checkbox_label"><input id="worldscrawl_auto_keep_waits" type="checkbox"> Approve the narrator&apos;s waits without asking (skip the wait card)</label>
      <div>Movement</div>
      <label class="checkbox_label"><input type="radio" name="worldscrawl_mode" value="commands"> Clicks and commands only</label>
      <label class="checkbox_label"><input type="radio" name="worldscrawl_mode" value="typed"> Clicks, commands and typed moves</label>
      <label class="checkbox_label"><input type="radio" name="worldscrawl_mode" value="tools"> Model moves with map tools (not recommended)</label>
      <label for="worldscrawl_nudge">Tool instructions (sent to the model each turn; leave empty to send nothing)</label>
      <textarea id="worldscrawl_nudge" class="text_pole" rows="4"></textarea>
      <div class="flex-container"><div id="worldscrawl_nudge_reset" class="menu_button">Restore default</div></div>
    </div>
  </div>
</div>`;
    document.getElementById('extensions_settings2')?.insertAdjacentHTML('beforeend', html);
    const en = document.getElementById('worldscrawl_enabled');
    en.checked = isOn();
    en.addEventListener('change', () => setEnabled(en.checked));
    const enNew = document.getElementById('worldscrawl_enable_new');
    enNew.checked = !!settings().enableNewChats;
    enNew.addEventListener('change', () => { settings().enableNewChats = enNew.checked; ctx().saveSettingsDebounced(); applyChatState(); });
    const input = document.getElementById('worldscrawl_url');
    input.value = settings().serverUrl;
    input.addEventListener('input', () => { settings().serverUrl = input.value.trim(); exitsCache.clear(); ctx().saveSettingsDebounced(); });
    input.addEventListener('change', () => { // shared code was loaded from the old server at startup: reload once the setting is saved
        if (sharedUrl() === sharedLoadedFrom) return;
        try { toastr.info(`WorldScrawl will reload the page to load its shared code from ${sharedUrl()}.`); } catch {}
        ctx().saveSettingsDebounced();
        setTimeout(() => location.reload(), 3000);
    });
    const who = document.getElementById('worldscrawl_who');
    who.value = settings().whoMoves ?? DEFAULTS.whoMoves;
    who.addEventListener('input', () => { settings().whoMoves = who.value; applyFacts(); ctx().saveSettingsDebounced(); });
    const showExits = document.getElementById('worldscrawl_show_exits');
    showExits.checked = !!settings().showExits;
    showExits.addEventListener('change', () => { settings().showExits = showExits.checked; ctx().saveSettingsDebounced(); renderAllExits(); });
    const autoKeep = document.getElementById('worldscrawl_auto_keep');
    autoKeep.checked = !!settings().autoKeep;
    autoKeep.addEventListener('change', () => { settings().autoKeep = autoKeep.checked; ctx().saveSettingsDebounced(); });
    const nex = document.getElementById('worldscrawl_narrate_expiries');
    nex.checked = settings().narrateExpiries !== false;
    nex.addEventListener('change', () => { settings().narrateExpiries = nex.checked; ctx().saveSettingsDebounced(); });
    const wxn = document.getElementById('worldscrawl_weather_numbers');
    wxn.checked = !!settings().weatherNumbers;
    wxn.addEventListener('change', () => { settings().weatherNumbers = wxn.checked; applyFacts(); ctx().saveSettingsDebounced(); });
    const akw = document.getElementById('worldscrawl_auto_keep_waits');
    akw.checked = !!settings().autoKeepWaits;
    akw.addEventListener('change', () => { settings().autoKeepWaits = akw.checked; ctx().saveSettingsDebounced(); });
    const flagTags = document.getElementById('worldscrawl_flag_tags');
    flagTags.checked = !!settings().flagTags;
    flagTags.addEventListener('change', () => { settings().flagTags = flagTags.checked; applyNudge(); ctx().saveSettingsDebounced(); });
    const retry = document.getElementById('worldscrawl_tracker_retry');
    retry.value = ['ask', 'auto'].includes(settings().trackerRetry) ? settings().trackerRetry : 'ask';
    retry.addEventListener('change', () => {
        const v = ['ask', 'auto'].includes(retry.value) ? retry.value : 'ask';
        settings().trackerRetry = v; retry.value = v; ctx().saveSettingsDebounced(); renderPatchCards();
    });
    const retries = document.getElementById('worldscrawl_tracker_retry_count');
    retries.value = String(Math.min(3, Math.max(1, Math.round(Number(settings().trackerRetryCount)) || 1)));
    retries.addEventListener('change', () => {
        const n = Math.min(3, Math.max(1, Math.round(Number(retries.value)) || 1));
        settings().trackerRetryCount = n; retries.value = String(n); ctx().saveSettingsDebounced();
    });
    const timeoutBox = document.getElementById('worldscrawl_call_timeout');
    timeoutBox.value = String(callTimeoutSeconds());
    timeoutBox.addEventListener('change', () => {
        const n = callTimeoutSeconds(timeoutBox.value); // empty or not a number: the default; too small: 15
        settings().callTimeoutSeconds = n; timeoutBox.value = String(n); ctx().saveSettingsDebounced();
    });
    const flagNpcs = document.getElementById('worldscrawl_flag_npcs');
    flagNpcs.checked = settings().flagNpcs !== false;
    flagNpcs.addEventListener('change', () => { settings().flagNpcs = flagNpcs.checked; applyTools(); applyFacts(); ctx().saveSettingsDebounced(); });
    document.querySelectorAll('input[name="worldscrawl_mode"]').forEach(r => {
        r.checked = r.value === settings().moveMode;
        r.addEventListener('change', () => { if (!r.checked) return; settings().moveMode = r.value; applyTools(); applyNudge(); applyFacts(); ctx().saveSettingsDebounced(); });
    });
    document.getElementById('worldscrawl_open_map').addEventListener('click', () => openMapWindow());
    document.getElementById('worldscrawl_test').addEventListener('click', () => { testConnection(); fillWorlds(); });
    const sel = document.getElementById('worldscrawl_world');
    sel.addEventListener('change', () => { settings().world = sel.value; ctx().saveSettingsDebounced(); });
    document.getElementById('worldscrawl_open_folder').addEventListener('click', () => openWorldFolder(''));
    document.getElementById('worldscrawl_open_world').addEventListener('click', () => openWorldFolder(sel.value || defaultWorldId || ''));
    document.querySelector('.worldscrawl_settings .inline-drawer-toggle')?.addEventListener('click', () => { refreshSaveName(); fillWorlds(); });
    document.getElementById('worldscrawl_save').addEventListener('click', () => saveWorld(document.getElementById('worldscrawl_save_name').value.trim() || document.getElementById('worldscrawl_save_name').placeholder, document.getElementById('worldscrawl_save_switch').checked, document.getElementById('worldscrawl_save_knowledge').checked, { confirm: true }).then(fillWorlds));
    fillWorlds();
    const nudge = document.getElementById('worldscrawl_nudge');
    nudge.value = settings().nudge;
    nudge.addEventListener('input', () => { settings().nudge = nudge.value; applyNudge(); ctx().saveSettingsDebounced(); });
    document.getElementById('worldscrawl_nudge_reset').addEventListener('click', () => { nudge.value = settings().nudge = DEFAULT_NUDGE; applyNudge(); ctx().saveSettingsDebounced(); });
}

export { addSettingsPanel };
