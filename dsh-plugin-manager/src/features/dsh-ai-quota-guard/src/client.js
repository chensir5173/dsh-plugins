window.__ModuleLoader__.load({
  id: 'dsh-ai-quota-guard',
  factory: function (require) {
    'use strict';
    const React = require('react');
    const h = React.createElement;

    const API = '/__dsh-ai-quota-guard';
    const SETTINGS_API = '/__dsh-plugin-manager/feature-settings';
    const FEATURE_ID = 'ai-quota-guard';
    const PLUGIN_HEADER = 'x-dsh-plugin';
    const PLUGIN_VALUE = 'dsh-ai-quota-guard';
    const SETTINGS_NS = 'ai-quota-guard';
    const BINDING_DIGEST_PATTERN = /^[0-9a-f]{64}$/;
    const STYLE_ELEMENT_ID = 'dsh-ai-quota-guard-styles';

    // Styling lives with the feature so the packaged client stays self-contained. All selectors
    // are scoped to .dshq; colors, borders and radii follow the host's light/dark theme tokens.
    const QUOTA_STYLES = `
      .dshq {
        --dshq-text: var(--dsw-alias-label-primary, #20242c);
        --dshq-muted: var(--dsw-alias-label-secondary, #5d6573);
        --dshq-faint: color-mix(in srgb, var(--dsw-alias-label-tertiary, #858d9b) 78%, var(--dsw-alias-label-primary, #20242c));
        --dshq-border: var(--dsw-alias-border-l3, rgba(115, 125, 145, .26));
        --dshq-line: var(--dsw-alias-border-l2, rgba(115, 125, 145, .16));
        --dshq-surface: var(--dsw-alias-bg-layer-3, #f7f8fb);
        --dshq-well: color-mix(in srgb, var(--dshq-text) 5%, transparent);
        --dshq-business: var(--dsw-alias-state-business-primary, #4268e8);
        --dshq-success: var(--dsw-alias-state-success-primary, #1a9162);
        --dshq-warn: var(--dsw-alias-state-warn-primary, #b87912);
        --dshq-error: var(--dsw-alias-state-error-primary, #d34a4a);
        --dshq-tone-text: var(--dshq-business-text);
        --dshq-business-text: color-mix(in srgb, var(--dshq-business) 42%, var(--dshq-text));
        --dshq-success-text: color-mix(in srgb, var(--dshq-success) 42%, var(--dshq-text));
        --dshq-warn-text: color-mix(in srgb, var(--dshq-warn) 38%, var(--dshq-text));
        --dshq-error-text: color-mix(in srgb, var(--dshq-error) 42%, var(--dshq-text));
        --dshq-mono: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
        box-sizing: border-box;
        color: var(--dshq-text);
        font-family: inherit;
        font-size: 13px;
        line-height: 1.5;
        -webkit-font-smoothing: antialiased;
      }
      .dshq *, .dshq *::before, .dshq *::after { box-sizing: border-box; }
      .dshq button, .dshq input, .dshq textarea { font-family: inherit; }
      .dshq .dshq-tone-green, .dshq.dshq-tone-green { --dshq-tone: var(--dshq-success); --dshq-tone-text: var(--dshq-success-text); }
      .dshq .dshq-tone-yellow, .dshq.dshq-tone-yellow { --dshq-tone: var(--dshq-warn); --dshq-tone-text: var(--dshq-warn-text); }
      .dshq .dshq-tone-red, .dshq.dshq-tone-red { --dshq-tone: var(--dshq-error); --dshq-tone-text: var(--dshq-error-text); }
      .dshq.dshq-tone-idle { --dshq-tone: var(--dshq-muted); --dshq-tone-text: var(--dshq-muted); }

      .dshq-settings {
        width: 100%;
        max-width: 840px;
        margin: 0 auto;
        padding: 4px 0 32px;
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      .dshq-overview {
        position: relative;
        isolation: isolate;
        overflow: hidden;
        padding: 20px 22px 20px;
        border: 1px solid var(--dshq-border);
        border-radius: var(--dsw-radius-xl, 18px);
        background: var(--dshq-surface);
        background-image: radial-gradient(130% 150% at 100% 0%, color-mix(in srgb, var(--dshq-tone, var(--dshq-business)) 13%, transparent) 0%, transparent 55%);
      }
      .dshq-overview::after {
        content: "";
        position: absolute;
        z-index: -1;
        right: 34px;
        top: -76px;
        width: 196px;
        height: 196px;
        border-radius: 50%;
        border: 1px solid var(--dshq-line);
        opacity: .7;
        pointer-events: none;
      }
      .dshq-overview-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; }
      .dshq-eyebrow { margin: 0 0 3px; color: var(--dshq-faint); font-size: 12px; font-weight: 650; line-height: 1.5; letter-spacing: .09em; }
      .dshq-title { margin: 0; color: var(--dshq-text); font-size: 20px; font-weight: 650; line-height: 1.3; letter-spacing: -.01em; }
      .dshq-badge {
        flex: none;
        display: inline-flex;
        align-items: center;
        gap: 7px;
        padding: 4px 10px 4px 9px;
        border: 1px solid var(--dshq-line);
        border-radius: 999px;
        background: color-mix(in srgb, var(--dshq-surface) 74%, transparent);
        color: var(--dshq-muted);
        font-size: 12px;
        font-weight: 600;
        line-height: 1.45;
        white-space: nowrap;
      }
      .dshq-badge-dot { width: 7px; height: 7px; flex: none; border-radius: 50%; background: var(--dshq-tone, var(--dshq-business)); box-shadow: 0 0 0 3px color-mix(in srgb, var(--dshq-tone, var(--dshq-business)) 17%, transparent); }
      .dshq-budget-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 10px; margin-top: 16px; }
      .dshq-budget-card {
        --dshq-tone: var(--dshq-business);
        padding: 13px 15px 12px;
        border: 1px solid var(--dshq-line);
        border-radius: var(--dsw-radius-lg, 12px);
        background: color-mix(in srgb, var(--dshq-well) 78%, var(--dshq-surface));
      }
      .dshq-budget-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
      .dshq-budget-name { min-width: 0; color: var(--dshq-muted); font-size: 12px; font-weight: 550; line-height: 1.45; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .dshq-budget-tag { flex: none; color: var(--dshq-tone-text); font-size: 12px; font-weight: 650; line-height: 1.45; }
      .dshq-budget-main { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; margin-top: 5px; }
      .dshq-budget-caption { color: var(--dshq-faint); font-size: 12px; }
      .dshq-budget-value { color: var(--dshq-text); font-size: 28px; font-weight: 650; line-height: 1.2; letter-spacing: -.03em; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .dshq-budget-status { margin: 4px 0 0; color: var(--dshq-muted); font-size: 12px; line-height: 1.5; }
      .dshq-tone-red .dshq-budget-value { color: var(--dshq-error-text); }
      .dshq-meter { position: relative; width: 100%; height: 6px; margin-top: 11px; overflow: hidden; border-radius: 999px; background: color-mix(in srgb, var(--dshq-muted) 16%, transparent); }
      .dshq-meter-fill { display: block; height: 100%; min-width: 0; border-radius: inherit; background: var(--dshq-tone, var(--dshq-business)); transition: width .24s ease; }
      .dshq-meter-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 6px; color: var(--dshq-faint); font-size: 12px; line-height: 1.5; }
      .dshq-meter-foot strong { color: var(--dshq-muted); font-weight: 600; font-variant-numeric: tabular-nums; }
      .dshq-empty { display: flex; align-items: flex-start; gap: 12px; margin-top: 16px; padding: 14px 15px; border: 1px solid var(--dshq-line); border-radius: var(--dsw-radius-lg, 12px); background: var(--dshq-well); }
      .dshq-empty-mark { flex: none; width: 34px; height: 34px; display: inline-flex; align-items: center; justify-content: center; border-radius: 10px; background: color-mix(in srgb, var(--dshq-business) 10%, transparent); color: var(--dshq-business); }
      .dshq-empty-mark::before { content: ""; width: 14px; height: 14px; border: 1.5px solid currentColor; border-radius: 50%; box-shadow: inset 0 0 0 3px var(--dshq-well); }
      .dshq-empty-title { margin: 0; color: var(--dshq-text); font-size: 13px; font-weight: 600; line-height: 1.5; }
      .dshq-empty-copy { margin: 2px 0 0; color: var(--dshq-muted); font-size: 12px; line-height: 1.65; }
      .dshq-loading { color: var(--dshq-muted); padding: 20px 22px; }

      .dshq-card { overflow: hidden; border: 1px solid var(--dshq-border); border-radius: var(--dsw-radius-xl, 16px); background: var(--dshq-surface); }
      .dshq-card-head { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 10px 16px; padding: 17px 20px 14px; }
      .dshq-heading-cluster { display: flex; align-items: flex-start; gap: 11px; min-width: 0; }
      .dshq-index { flex: none; display: inline-flex; align-items: center; justify-content: center; min-width: 29px; height: 24px; margin-top: 1px; padding: 0 6px; border-radius: 7px; background: var(--dshq-well); color: var(--dshq-faint); font-family: var(--dshq-mono); font-size: 12px; font-weight: 600; letter-spacing: .02em; }
      .dshq-card-title { margin: 0; color: var(--dshq-text); font-size: 14px; font-weight: 600; line-height: 1.45; }
      .dshq-card-desc { margin: 3px 0 0; color: var(--dshq-muted); font-size: 12px; line-height: 1.6; }
      .dshq-meta { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 6px; max-width: 100%; }
      .dshq-meta-chip { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 3px 8px; border-radius: 6px; background: var(--dshq-well); color: var(--dshq-faint); font-size: 12px; line-height: 1.55; }
      .dshq-card-body { padding: 17px 20px 19px; border-top: 1px solid var(--dshq-line); }
      .dshq-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 15px 18px; }
      .dshq-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
      .dshq-field-label { display: flex; align-items: baseline; gap: 6px; color: var(--dshq-text); font-size: 13px; font-weight: 500; line-height: 1.5; }
      .dshq-field-optional { color: var(--dshq-faint); font-size: 12px; font-weight: 400; }
      .dshq-input-box { position: relative; display: flex; align-items: center; }
      .dshq-currency { position: absolute; left: 11px; color: var(--dshq-faint); font-size: 12px; pointer-events: none; }
      .dshq-input, .dshq-textarea { width: 100%; margin: 0; border: 1px solid var(--dshq-border); border-radius: 9px; background: var(--dshq-well); color: var(--dshq-text); font-size: 13px; line-height: 1.5; outline: none; transition: border-color .15s, background .15s, box-shadow .15s; }
      .dshq-input { height: 36px; padding: 0 11px; }
      .dshq-input-money { padding-left: 25px; font-variant-numeric: tabular-nums; }
      .dshq-input::placeholder, .dshq-textarea::placeholder { color: var(--dshq-faint); opacity: .82; }
      .dshq-input:focus, .dshq-textarea:focus { border-color: var(--dshq-business); background: var(--dshq-surface); box-shadow: 0 0 0 3px color-mix(in srgb, var(--dshq-business) 14%, transparent); }
      .dshq-select-field { margin-bottom: 16px; padding-bottom: 16px; border-bottom: 1px solid var(--dshq-line); }
      .dshq-select { width: 100%; height: 36px; margin: 0; padding: 0 10px; border: 1px solid var(--dshq-border); border-radius: 9px; background: var(--dshq-well); color: var(--dshq-text); font-family: inherit; font-size: 13px; line-height: 1.5; outline: none; cursor: pointer; }
      .dshq-select:focus { border-color: var(--dshq-business); background: var(--dshq-surface); box-shadow: 0 0 0 3px color-mix(in srgb, var(--dshq-business) 14%, transparent); }
      .dshq-field-hint { margin: 0; color: var(--dshq-faint); font-size: 12px; line-height: 1.55; }
      .dshq-field-block { margin-top: 17px; padding-top: 17px; border-top: 1px solid var(--dshq-line); }
      .dshq-field-block .dshq-field-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
      .dshq-textarea { display: block; min-height: 86px; padding: 9px 11px; resize: vertical; font-family: var(--dshq-mono); font-size: 12px; line-height: 1.65; }

      .dshq-switch-list { display: flex; flex-direction: column; }
      .dshq-switch-row { display: flex; align-items: center; justify-content: space-between; gap: 18px; padding: 12px 0; cursor: pointer; }
      .dshq-switch-row:first-child { padding-top: 0; }
      .dshq-switch-row:last-child { padding-bottom: 0; }
      .dshq-switch-row + .dshq-switch-row { border-top: 1px solid var(--dshq-line); }
      .dshq-switch-copy { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
      .dshq-switch-title { color: var(--dshq-text); font-size: 13px; font-weight: 500; line-height: 1.55; }
      .dshq-switch-desc { color: var(--dshq-faint); font-size: 12px; line-height: 1.6; }
      .dshq-switch { position: relative; flex: none; display: inline-flex; width: 36px; height: 20px; }
      .dshq-switch input { position: absolute; z-index: 1; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
      .dshq-switch-track { position: absolute; inset: 0; border-radius: 999px; background: var(--dshq-border); transition: background .16s ease; pointer-events: none; }
      .dshq-switch-track::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0, 0, 0, .18); transition: transform .16s ease; }
      .dshq-switch input:checked + .dshq-switch-track { background: var(--dshq-business); }
      .dshq-switch input:checked + .dshq-switch-track::after { transform: translateX(16px); }
      .dshq-switch input:focus-visible + .dshq-switch-track { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dshq-business)); outline-offset: 2px; }
      .dshq-switch input:disabled + .dshq-switch-track { opacity: .45; }

      .dshq-form-footer { display: flex; align-items: center; flex-wrap: wrap; gap: 9px; margin-top: 18px; padding-top: 16px; border-top: 1px solid var(--dshq-line); }
      .dshq-action-row { margin-top: 0; padding: 3px 3px 0; border-top: 0; }
      .dshq-footer-copy { flex: 1; min-width: 155px; margin: 0; color: var(--dshq-faint); font-size: 12px; line-height: 1.55; }
      .dshq-button { appearance: none; -webkit-appearance: none; display: inline-flex; align-items: center; justify-content: center; height: 34px; margin: 0; padding: 0 14px; border: 1px solid transparent; border-radius: 9px; cursor: pointer; font-size: 13px; font-weight: 550; line-height: 1; white-space: nowrap; transition: background .15s, border-color .15s, opacity .15s; }
      .dshq-button:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dshq-business)); outline-offset: 1px; }
      .dshq-button:disabled { opacity: .42; cursor: default; }
      .dshq-button-primary { background: var(--dsw-alias-label-primary, #20242c); color: var(--dsw-alias-bg-layer-3, #fff); }
      .dshq-button-primary:hover:not(:disabled) { opacity: .88; }
      .dshq-button-secondary { border-color: var(--dshq-border); background: var(--dshq-well); color: var(--dshq-text); }
      .dshq-button-secondary:hover:not(:disabled), .dshq-button-ghost:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, var(--dshq-well)); }
      .dshq-button-ghost { height: 30px; padding: 0 10px; background: transparent; color: var(--dshq-muted); }
      .dshq-button-danger { height: 30px; padding: 0 11px; border-color: color-mix(in srgb, var(--dshq-error) 28%, var(--dshq-line)); background: transparent; color: var(--dshq-error-text); }
      .dshq-button-danger:hover:not(:disabled) { background: color-mix(in srgb, var(--dshq-error) 9%, transparent); }
      .dshq-message { display: flex; align-items: flex-start; gap: 8px; margin: 12px 0 0; padding: 9px 11px; border: 1px solid var(--dshq-line); border-radius: 9px; background: var(--dshq-well); color: var(--dshq-muted); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
      .dshq-settings > .dshq-message { margin: 0; }
      .dshq-card-body > .dshq-message:first-child { margin-top: 0; }
      .dshq-message::before { content: ""; flex: none; width: 6px; height: 6px; margin-top: 6px; border-radius: 50%; background: currentColor; }
      .dshq-message-error { border-color: color-mix(in srgb, var(--dshq-error) 35%, var(--dshq-line)); background: color-mix(in srgb, var(--dshq-error) 7%, var(--dshq-surface)); color: var(--dshq-error-text); }
      .dshq-message-success { color: var(--dshq-text); }
      .dshq-message-success::before { background: var(--dshq-success); }
      .dshq-message-info::before { background: var(--dshq-business); }

      .dshq-auth-list { display: flex; flex-direction: column; gap: 9px; }
      .dshq-auth-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 12px; padding: 12px 13px; border: 1px solid var(--dshq-line); border-radius: 11px; background: var(--dshq-well); }
      .dshq-auth-main { flex: 1; min-width: 180px; display: flex; flex-direction: column; gap: 5px; }
      .dshq-auth-title { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; color: var(--dshq-text); font-size: 13px; font-weight: 600; line-height: 1.5; }
      .dshq-auth-pill { display: inline-flex; align-items: center; padding: 1px 7px; border: 1px solid var(--dshq-line); border-radius: 999px; color: var(--dshq-faint); font-size: 12px; font-weight: 550; line-height: 1.55; white-space: nowrap; }
      .dshq-auth-pill.is-authorized { border-color: color-mix(in srgb, var(--dshq-success) 28%, var(--dshq-line)); background: color-mix(in srgb, var(--dshq-success) 8%, transparent); color: var(--dshq-success-text); }
      .dshq-binding-digest, .dsh-quota-binding-digest { display: block; max-width: 100%; padding: 4px 7px; border-radius: 6px; background: color-mix(in srgb, var(--dshq-text) 4%, transparent); color: var(--dshq-faint); font-family: var(--dshq-mono); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; word-break: break-all; }
      .dshq-empty-inline { margin: 0; padding: 12px 13px; border: 1px dashed var(--dshq-line); border-radius: 10px; color: var(--dshq-muted); font-size: 12px; line-height: 1.6; }

      .dshq-modal { position: fixed; z-index: 10040; inset: 0; width: min(470px, calc(100vw - 32px)); height: fit-content; max-height: calc(100dvh - 40px); margin: auto; padding: 22px; overflow: auto; border: 1px solid var(--dshq-border); border-radius: var(--dsw-radius-xl, 18px); background: var(--dshq-surface); color: var(--dshq-text); box-shadow: 0 0 0 100vmax rgba(15, 18, 28, .44), var(--dsw-elevation-panel, 0 18px 48px rgba(0, 0, 0, .24)); }
      .dshq-modal-kicker { margin: 0 0 4px; color: var(--dshq-business-text); font-size: 12px; font-weight: 650; letter-spacing: .06em; }
      .dshq-modal-title { margin: 0; color: var(--dshq-text); font-size: 16px; font-weight: 600; line-height: 1.45; overflow-wrap: anywhere; }
      .dshq-modal-source { margin-top: 9px; color: var(--dshq-muted); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
      .dshq-modal .dshq-binding-digest { margin-top: 10px; padding: 10px 11px; line-height: 1.75; }
      .dshq-modal-copy { margin: 13px 0 0; color: var(--dshq-muted); font-size: 12px; line-height: 1.7; }
      .dshq-modal-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; margin-top: 18px; }

      .dshq-footnote { display: flex; align-items: flex-start; gap: 7px; padding: 0 3px; color: var(--dshq-faint); font-size: 12px; line-height: 1.6; }
      .dshq-footnote-mark { flex: none; width: 5px; height: 5px; margin-top: 6px; border-radius: 50%; background: var(--dshq-border); }

      .dshq-session-panel { width: 100%; min-width: 0; display: flex; flex-direction: column; gap: 8px; padding: 2px 0; color: var(--dshq-text); font-size: 12px; }
      .dshq-panel-toolbar { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
      .dshq-segmented { display: inline-flex; align-items: center; gap: 2px; padding: 2px; border: 1px solid var(--dshq-line); border-radius: 9px; background: var(--dshq-well); }
      .dshq-segment { appearance: none; min-height: 24px; padding: 2px 8px; border: 0; border-radius: 6px; background: transparent; color: var(--dshq-muted); font-size: 12px; line-height: 1.4; cursor: pointer; }
      .dshq-segment:hover { background: var(--dshq-surface); color: var(--dshq-text); }
      .dshq-segment.is-active { background: var(--dshq-surface); color: var(--dshq-text); font-weight: 600; box-shadow: 0 1px 2px rgba(0, 0, 0, .08); }
      .dshq-segment:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dshq-business)); outline-offset: 1px; }
      .dshq-segment:disabled { cursor: default; opacity: .6; }
      .dshq-panel-rows { display: flex; flex-direction: column; gap: 7px; }
      .dshq-panel-source { --dshq-tone: var(--dshq-business); min-width: 0; border: 1px solid var(--dshq-line); border-radius: 11px; background: var(--dshq-well); }
      .dshq-panel-source-detailed { padding: 10px 11px; }
      .dshq-panel-source-compact { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; padding: 8px 10px; }
      .dshq-panel-source-compact .dshq-mini-label { flex: 1 1 100px; }
      .dshq-panel-figure { display: inline-flex; align-items: baseline; gap: 5px; margin-left: auto; }
      .dshq-panel-caption { color: var(--dshq-faint); font-size: 12px; line-height: 1.4; }
      .dshq-panel-free { color: var(--dshq-text); font-size: 14px; font-weight: 650; line-height: 1.4; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .dshq-panel-source-compact.dshq-tone-red .dshq-panel-free { color: var(--dshq-error-text); }
      .dshq-panel-ratio { flex: none; padding: 2px 6px; border-radius: 6px; background: color-mix(in srgb, var(--dshq-tone) 9%, transparent); color: var(--dshq-tone-text); font-size: 12px; font-weight: 600; line-height: 1.5; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .dshq-panel-source .dshq-meter { height: 4px; margin-top: 8px; }
      .dshq-panel-error { padding: 6px 8px; border-radius: 8px; background: color-mix(in srgb, var(--dshq-error) 8%, transparent); color: var(--dshq-error-text); font-size: 12px; line-height: 1.5; }
      .dshq-panel-unavailable { display: flex; flex-direction: column; gap: 3px; padding: 9px 10px; border: 1px solid var(--dshq-line); border-radius: 11px; background: var(--dshq-well); }
      .dshq-panel-unavailable-title { color: var(--dshq-text); font-size: 13px; font-weight: 600; line-height: 1.5; }
      .dshq-panel-unavailable-detail { color: var(--dshq-muted); font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; }
      .dshq-mini-top { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
      .dshq-mini-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dshq-text); font-size: 12px; font-weight: 600; line-height: 1.5; }
      .dshq-mini-status { flex: none; max-width: 64%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dshq-tone-text); font-size: 12px; font-weight: 600; line-height: 1.5; font-variant-numeric: tabular-nums; }
      .dshq-mini-meta { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 8px; margin-top: 6px; color: var(--dshq-muted); font-size: 12px; line-height: 1.55; }
      .dshq-mini-times { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 1px 8px; margin-top: 3px; color: var(--dshq-faint); font-size: 12px; line-height: 1.55; }
      .dshq-refresh { align-self: stretch; width: 100%; height: 30px; border: 1px solid var(--dshq-line); border-radius: 9px; background: transparent; color: var(--dshq-muted); cursor: pointer; font-size: 12px; }
      .dshq-refresh:hover { background: var(--dshq-well); color: var(--dshq-text); }
      .dshq-refresh:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dshq-business)); outline-offset: 1px; }

      .dshq-composer { --dshq-tone: var(--dshq-business); --dshq-tone-text: var(--dshq-business-text); display: inline-flex; align-items: center; gap: 8px; min-width: 0; max-width: 360px; padding: 4px 10px 4px 9px; border: 1px solid var(--dshq-line); border-radius: 10px; background: var(--dshq-well); font-size: 12px; line-height: 1.4; }
      .dshq-composer-dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--dshq-tone); }
      .dshq-composer-copy { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
      .dshq-composer-top { display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 6px; min-width: 0; }
      .dshq-composer-label { max-width: 120px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dshq-text); font-weight: 600; }
      .dshq-composer-status { color: var(--dshq-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
      .dshq-composer-detail { display: flex; flex-wrap: wrap; gap: 0 8px; color: var(--dshq-faint); font-size: 12px; line-height: 1.45; white-space: nowrap; }

      .dshq-overlay { position: fixed; z-index: 10030; top: 26px; right: 24px; display: flex; flex-direction: column; align-items: stretch; gap: 11px; width: min(390px, calc(100vw - 32px)); pointer-events: none; }
      .dshq-alert-dialog { pointer-events: auto; padding: 18px 18px 16px; border: 1px solid color-mix(in srgb, var(--dshq-error) 32%, var(--dshq-border)); border-radius: var(--dsw-radius-xl, 16px); background: var(--dshq-surface); color: var(--dshq-text); box-shadow: var(--dsw-elevation-panel, 0 14px 36px rgba(0, 0, 0, .2)); }
      .dshq-alert-head { display: flex; align-items: flex-start; gap: 10px; }
      .dshq-alert-mark { flex: none; width: 26px; height: 26px; display: inline-flex; align-items: center; justify-content: center; border-radius: 8px; background: color-mix(in srgb, var(--dshq-error) 12%, transparent); color: var(--dshq-error-text); font-size: 14px; font-weight: 700; line-height: 1; }
      .dshq-alert-heading { min-width: 0; }
      .dshq-alert-title { margin: 0; color: var(--dshq-text); font-size: 14px; font-weight: 650; line-height: 1.5; overflow-wrap: anywhere; }
      .dshq-alert-source { margin-top: 1px; color: var(--dshq-faint); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
      .dshq-alert-metrics { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 13px; }
      .dshq-alert-metric { min-width: 0; padding: 9px 10px; border-radius: 9px; background: var(--dshq-well); }
      .dshq-alert-metric-label { display: block; color: var(--dshq-faint); font-size: 12px; line-height: 1.5; }
      .dshq-alert-metric-value { display: block; margin-top: 2px; color: var(--dshq-text); font-size: 16px; font-weight: 650; line-height: 1.4; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .dshq-alert-metric.is-error .dshq-alert-metric-value { color: var(--dshq-error-text); }
      .dshq-alert-details { display: flex; flex-direction: column; gap: 4px; margin-top: 11px; padding: 0 2px; }
      .dshq-alert-details > div { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; color: var(--dshq-muted); font-size: 12px; line-height: 1.6; }
      .dshq-alert-details strong { color: var(--dshq-text); font-weight: 550; font-variant-numeric: tabular-nums; }
      .dshq-alert-explain { margin: 12px 0 0; padding: 9px 10px; border-left: 2px solid var(--dshq-tone, var(--dshq-error)); border-radius: 0 7px 7px 0; background: var(--dshq-well); color: var(--dshq-muted); font-size: 12px; line-height: 1.65; }
      .dshq-alert-dismiss { width: 100%; height: 32px; margin-top: 13px; }

      @media (max-width: 560px) {
        .dshq-overview { padding: 17px 16px; }
        .dshq-card-head { padding: 15px 16px 12px; }
        .dshq-card-body { padding: 15px 16px 17px; }
        .dshq-meta { justify-content: flex-start; padding-left: 38px; }
      }
      @media (max-width: 430px) {
        .dshq-fields { grid-template-columns: minmax(0, 1fr); gap: 13px; }
        .dshq-overview-head { flex-wrap: wrap; gap: 9px; }
        .dshq-footer-copy { flex-basis: 100%; }
        .dshq-modal { padding: 18px; }
        .dshq-overlay { top: 12px; right: 12px; }
      }
      @media (prefers-reduced-motion: reduce) {
        .dshq-meter-fill, .dshq-switch-track, .dshq-switch-track::after, .dshq-input, .dshq-textarea, .dshq-button { transition: none; }
      }
    `;

    function ensureQuotaStyles() {
      if (typeof document === 'undefined' || !document || !document.head || typeof document.createElement !== 'function') return;
      let el = typeof document.getElementById === 'function' ? document.getElementById(STYLE_ELEMENT_ID) : null;
      if (!el && typeof document.querySelector === 'function') {
        el = document.querySelector('style[data-dsh-quota-styles="true"]');
      }
      if (!el) {
        el = document.createElement('style');
        el.id = STYLE_ELEMENT_ID;
        if (typeof el.setAttribute === 'function') el.setAttribute('data-dsh-quota-styles', 'true');
        if (!el.id) el.id = STYLE_ELEMENT_ID;
        document.head.appendChild(el);
      }
      el.textContent = QUOTA_STYLES;
    }
    function removeQuotaStyles() {
      if (typeof document === 'undefined' || !document || !document.head || typeof document.getElementById !== 'function') return;
      const el = document.getElementById(STYLE_ELEMENT_ID);
      if (el && el.parentNode === document.head && typeof document.head.removeChild === 'function') {
        document.head.removeChild(el);
      }
    }

    // ------------------------------------------------------------------ module state
    const state = {
      snapshot: null,
      // Allowlisted host "unavailable" health (sleeping/unconfigured) kept separate from the
      // trusted snapshot. It never carries sources, budgets, amounts or a trusted flag.
      health: null,
      alerts: [],
      error: null,
      online: true,
      // Last structurally valid display choice reported by the host. Kept only for the
      // visibility choice so the panel does not vanish while data is unavailable.
      panelMode: null,
      generation: 0,
      monitor: false,
      timer: null,
      pollAbort: null,
      pollToken: 0,
      snapshotSeq: 0,
      claimAbort: null,
      refreshAbort: null,
      refreshToken: 0,
      authAbort: null,
      authEpoch: 0,
      authToken: 0,
      authPending: null,
      refreshing: false,
      claiming: false,
      claimToken: 0,
      claimSignature: null,
      claimedSignature: null,
      dismissed: new Map(),
      now: function () { return Date.now() },
    };
    const listeners = new Set();

    function emit() {
      listeners.forEach(function (fn) { try { fn() } catch (_) { /* listener must not break monitor */ } });
    }
    function getNow() {
      try {
        const v = state.now()
        return typeof v === 'number' ? v : Date.parse(v)
      } catch (_) { return NaN }
    }
    function getSnapshot() {
      return {
        state: state.snapshot,
        health: state.health ? copyUnavailableHealth(state.health) : null,
        alerts: state.alerts.slice(),
        error: state.error,
        online: state.online,
        panelMode: state.panelMode,
        claiming: state.claiming,
      };
    }

    // ------------------------------------------------------------------ host availability
    // The real host answers GET /state with HTTP 200 and {ok:false, phase:'sleeping', reason,
    // gaps, trusted:false} while it has no transport / trusted network / credentials / store.
    // That is a normal "not ready yet" state, not a failed HTTP read. Only an allowlisted,
    // side-effect-free summary of those codes is retained; anything else is treated as an error.
    const HEALTH_CODE_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;
    function safeHealthCode(value) {
      return typeof value === 'string' && HEALTH_CODE_PATTERN.test(value) ? value : null;
    }
    function copyUnavailableHealth(health) {
      const copy = { phase: health.phase, reason: health.reason, gaps: health.gaps.slice() };
      if (Number.isFinite(health.normalIntervalMs) && health.normalIntervalMs > 0) copy.normalIntervalMs = health.normalIntervalMs;
      return copy;
    }
    function parseUnavailableHealth(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
      if (value.ok !== false) return null;
      if (value.phase !== 'sleeping' && value.phase !== 'unconfigured') return null;
      if (value.error !== undefined) return null;
      if (value.trusted === true) return null;
      let reason = null;
      if (value.reason !== undefined && value.reason !== null) {
        reason = safeHealthCode(value.reason);
        if (!reason) return null;
      }
      const gaps = [];
      if (value.gaps !== undefined) {
        if (!Array.isArray(value.gaps)) return null;
        for (const gap of value.gaps) {
          const code = safeHealthCode(gap);
          if (!code) return null;
          if (gaps.indexOf(code) === -1) gaps.push(code);
        }
      }
      if (!reason && gaps.length === 0) return null;
      const health = { phase: value.phase, reason: reason, gaps: gaps };
      const interval = Number(value.normalIntervalMs);
      if (Number.isFinite(interval) && interval > 0 && interval <= 3600000) health.normalIntervalMs = interval;
      return health;
    }
    const UNAVAILABLE_COPY = {
      'transport-unavailable': { title: '尚未接入额度服务', detail: '额度查询通道尚未接入，接入后才会显示可用额度与进度；当前不会显示任何金额或进度。' },
      'network-signal-unavailable': { title: '等待受控网络接入', detail: '受控网络尚未就绪，接入前不会查询额度或显示金额。' },
      'network-untrusted': { title: '等待受控网络', detail: '当前网络不在受控范围内，恢复受控网络后才会读取额度；当前不会显示任何金额。' },
      'capability-unavailable': { title: '等待接入额度查询', detail: '额度查询能力尚未就绪，当前不会显示任何金额或进度。' },
      'credential-unavailable': { title: '等待额度凭据接入', detail: '额度查询凭据尚未就绪，接入前不会显示金额或发起费用查询。' },
      'credentials-unavailable': { title: '等待额度凭据接入', detail: '额度查询凭据尚未就绪，接入前不会显示金额或发起费用查询。' },
      'not-configured': { title: '尚未接入额度数据源', detail: '完成额度数据源接入与授权后，这里会显示可用额度与预算进度。' },
      'source-unavailable': { title: '尚未接入额度数据源', detail: '额度数据源尚未接入，完成接入与授权后这里会显示可用额度与预算进度。' },
      'no-data-source': { title: '尚未接入额度数据源', detail: '额度数据源尚未接入，完成接入与授权后这里会显示可用额度与预算进度。' },
      'feature-disabled': { title: '额度守护已停用', detail: '在功能管理中启用额度守护后会恢复读取，当前不会显示金额。' },
      'store-unavailable': { title: '额度服务暂不可用', detail: '宿主额度存储尚未接入或尚未就绪，稍后会自动重试，也可以手动刷新。' },
      'profile-unavailable': { title: '额度服务暂不可用', detail: '宿主配置文件尚未接入或尚未就绪，稍后会自动重试，也可以手动刷新。' },
      'host-unavailable': { title: '额度服务暂不可用', detail: '宿主额度服务尚未接入或尚未就绪，稍后会自动重试，也可以手动刷新。' },
      'disposed': { title: '额度守护已停止', detail: '额度查询已停止，重新启用或刷新后会恢复读取。' },
    };
    function describeUnavailable(health) {
      const candidates = [];
      if (health.reason) candidates.push(health.reason);
      for (const gap of health.gaps) candidates.push(gap);
      for (const code of candidates) {
        if (Object.prototype.hasOwnProperty.call(UNAVAILABLE_COPY, code)) return UNAVAILABLE_COPY[code];
      }
      return { title: '等待接入额度服务', detail: '额度服务尚未接入或正在准备中，稍后会自动重试，也可以手动刷新；当前不会显示任何金额或进度。' };
    }
    function acceptUnavailableHealth(health) {
      state.snapshotSeq += 1;
      state.snapshot = null;
      state.alerts = [];
      clearTimer();
      invalidateClaims();
      invalidateAuth();
      state.health = copyUnavailableHealth(health);
      state.error = null;
      scheduleNext(health);
      emit();
    }
    function subscribe(fn) {
      listeners.add(fn);
      return function () { listeners.delete(fn) };
    }
    function useQuotaSnapshot() {
      const pair = React.useState(0);
      const setTick = pair[1];
      React.useEffect(function () {
        const fn = function () { setTick(function (n) { return n + 1 }) };
        listeners.add(fn);
        return function () { listeners.delete(fn) };
      }, []);
      return getSnapshot();
    }

    // ------------------------------------------------------------------ formatting / pure helpers
    function beijingDay(ms) {
      return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10);
    }
    function isRedacted(value) {
      return value === '[redacted]' || value === '***' || value === '<redacted>' || value === 'REDACTED';
    }
    function formatMoney(cents, currency) {
      const n = Number(cents);
      if (!Number.isFinite(n)) return '—';
      const cur = typeof currency === 'string' && currency ? currency : 'CNY';
      const symbol = cur === 'CNY' || cur === 'RMB' ? '¥' : cur === 'USD' ? '$' : cur === 'EUR' ? '€' : cur + ' ';
      const abs = Math.abs(Math.round(n));
      const frac = String(abs % 100).padStart(2, '0');
      const whole = String(Math.floor(abs / 100));
      return (n < 0 ? '-' : '') + symbol + whole + '.' + frac;
    }
    // Convert a user-entered yuan string to integer cents without floating point.
    function yuanToCents(value) {
      if (typeof value !== 'string') return null;
      const text = value.trim();
      if (!/^\d{1,12}(\.\d{1,2})?$/.test(text)) return null;
      const parts = text.split('.');
      const whole = Number(parts[0]);
      const frac = parts.length > 1 ? Number((parts[1] + '00').slice(0, 2)) : 0;
      const cents = whole * 100 + frac;
      if (!Number.isSafeInteger(cents)) return null;
      return cents;
    }
    function centsToYuanInput(cents) {
      const n = Number(cents);
      if (!Number.isFinite(n)) return '';
      if (Math.round(n) % 100 === 0) return String(Math.round(n) / 100);
      return (Math.round(n) / 100).toFixed(2);
    }
    function parseModelsText(text) {
      const out = [];
      const seen = new Set();
      String(text == null ? '' : text).split(/[\s,，;；]+/).forEach(function (part) {
        const item = part.trim();
        if (!item || seen.has(item)) return;
        seen.add(item);
        out.push(item);
      });
      return out;
    }
    function formatClock(iso) {
      if (typeof iso !== 'string' || !iso) return '—';
      const t = Date.parse(iso);
      if (!Number.isFinite(t)) return '—';
      return new Date(t + 8 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');
    }
    function formatRatio(budget) {
      const monthly = Number(budget.monthlyBudgetCents);
      const remaining = Number(budget.effectiveRemainingCents);
      if (!(monthly > 0) || !Number.isFinite(remaining)) return '—';
      const ratio = Math.max(0, Math.min(1, remaining / monthly)) * 100;
      return ratio.toFixed(1) + '%';
    }
    function ratioNumber(budget) {
      const text = formatRatio(budget);
      return text.endsWith('%') ? Number(text.slice(0, -1)) : null;
    }
    const PANEL_MODES = ['compact', 'detailed', 'hidden'];
    function validPanelMode(value) {
      return PANEL_MODES.indexOf(value) >= 0 ? value : null;
    }
    // Old hosts only sent display.sidebar. Keep reading that shape for one release; the current
    // host always projects display.panelMode, including the compatibility showSidebar field.
    function panelModeOf(display) {
      if (!display || typeof display !== 'object') return 'compact';
      const mode = validPanelMode(display.panelMode);
      if (mode) return mode;
      return display.sidebar === false ? 'hidden' : 'detailed';
    }
    function rememberPanelMode(host) {
      if (!host || typeof host !== 'object') return;
      const display = host.display;
      if (!display || typeof display !== 'object') return;
      const mode = validPanelMode(display.panelMode);
      if (mode) {
        state.panelMode = mode;
      } else if (typeof display.sidebar === 'boolean') {
        state.panelMode = display.sidebar === false ? 'hidden' : 'detailed';
      }
    }

    // Fail-closed projection of one source budget at read time. Amounts are never recomputed.
    function validateBudget(hostState, source, nowMs) {
      if (!hostState || typeof hostState !== 'object') return null;
      if (hostState.ok !== true || hostState.trusted !== true || hostState.phase !== 'active') return null;
      if (!source || typeof source !== 'object' || source.authorized !== true) return null;
      if (isRedacted(source.label)) return null;
      const b = source.budget;
      if (!b || typeof b !== 'object') return null;
      if (b.usable !== true || b.stale === true || b.trustworthy !== true) return null;
      if (b.level !== 'green' && b.level !== 'yellow' && b.level !== 'red') return null;
      const now = Number(nowMs);
      if (!Number.isFinite(now)) return null;
      const snap = Date.parse(b.snapshotAsOf);
      const comp = Date.parse(b.computedAt);
      if (!Number.isFinite(snap) || !Number.isFinite(comp)) return null;
      if (snap > now || comp > now) return null;
      const staleAfter = Number(b.staleAfterMs) > 0 ? Number(b.staleAfterMs) : Number(hostState.staleAfterMs);
      if (!Number.isFinite(staleAfter) || staleAfter <= 0) return null;
      if (now - snap > staleAfter || now - comp > staleAfter) return null;
      if (typeof hostState.today !== 'string' || !hostState.today) return null;
      if (hostState.today !== beijingDay(now)) return null;
      if (b.today !== hostState.today) return null;
      if (typeof b.period !== 'string' || b.period !== hostState.today.slice(0, 7)) return null;
      for (const key of ['freeCents', 'gapCents', 'safetyLineCents', 'effectiveRemainingCents', 'monthlyBudgetCents']) {
        if (typeof b[key] !== 'number' || !Number.isFinite(b[key])) return null;
      }
      if (typeof b.currency !== 'string' || !b.currency) return null;
      return b;
    }
    function validEntries(hostState, nowMs) {
      if (!hostState || !Array.isArray(hostState.sources)) return [];
      const out = [];
      hostState.sources.forEach(function (source) {
        const budget = validateBudget(hostState, source, nowMs);
        if (budget) out.push({ source: source, budget: budget });
      });
      return out;
    }
    function statusLine(budget) {
      if (budget.level === 'green') return '可自由支配 ' + formatMoney(budget.freeCents, budget.currency);
      if (budget.level === 'yellow') return '接近安全线 · 可支配 ' + formatMoney(budget.freeCents, budget.currency);
      return '缺口 ' + formatMoney(Math.abs(budget.gapCents), budget.currency);
    }

    // ------------------------------------------------------------------ monitor
    function clearTimer() {
      if (state.timer !== null) {
        try { clearTimeout(state.timer) } catch (_) { /* ignore */ }
        state.timer = null;
      }
    }
    function scheduleNext(hostState) {
      clearTimer();
      if (!state.monitor || state.online === false || !hostState || typeof hostState !== 'object') return;
      let delay = Number(hostState.normalIntervalMs);
      if (!(delay > 0)) delay = 300000;
      const near = Number(hostState.nearIntervalMs);
      if (near > 0 && Array.isArray(hostState.sources) && hostState.sources.some(function (s) {
        return s && (s.status === 'near' || s.status === 'low' || s.pending === true || s.refreshing === true);
      })) delay = near;
      const timerAt = Date.parse(hostState.timerAt);
      if (Number.isFinite(timerAt)) {
        const until = timerAt - getNow();
        if (until > 0 && until < delay) delay = until;
      }
      delay = Math.max(1000, delay);
      state.timer = setTimeout(function () {
        state.timer = null;
        if (state.monitor && state.online !== false) void pollState();
      }, delay);
      if (state.timer && typeof state.timer.unref === 'function') state.timer.unref();
    }
    function invalidateAuth() {
      state.authEpoch += 1;
      state.authPending = null;
      if (state.authAbort && typeof state.authAbort.abort === 'function') {
        try { state.authAbort.abort() } catch (_) { /* ignore */ }
      }
      state.authAbort = null;
    }
    // The busy flag is derived from the module pending token, scoped to the connection generation
    // and auth epoch. Once either changes (offline, reset, untrusted/state failure), old operations
    // are no longer busy and their finally blocks cannot clear a newer operation.
    function authBusyNow() {
      const op = state.authPending;
      return !!op && op.epoch === state.authEpoch && op.gen === state.generation && state.online !== false;
    }
    function beginAuthOp() {
      const op = { token: ++state.authToken, epoch: state.authEpoch, gen: state.generation };
      state.authPending = op;
      emit();
      return op;
    }
    function isCurrentAuthOp(op) {
      return !!op && state.authPending === op && op.epoch === state.authEpoch && op.gen === state.generation && state.online !== false;
    }
    function endAuthOp(op) {
      if (op && state.authPending === op) {
        state.authPending = null;
        emit();
      }
    }
    // Disabling or clearing alerts voids every claim issued earlier. A later re-enable starts a
    // brand new claim token; old completions/finally blocks can neither land nor clear its claiming.
    function invalidateClaims() {
      state.claimToken += 1;
      if (state.claimAbort && typeof state.claimAbort.abort === 'function') {
        try { state.claimAbort.abort() } catch (_) { /* ignore */ }
      }
      state.claimAbort = null;
      state.claiming = false;
      state.claimSignature = null;
      state.claimedSignature = null;
    }
    function goOffline() {
      state.online = false;
      state.generation += 1;
      state.snapshotSeq += 1;
      clearTimer();
      abortInFlight();
      invalidateAuth();
      state.snapshot = null;
      state.alerts = [];
      state.claiming = false;
      state.refreshing = false;
      state.claimToken += 1;
      state.claimSignature = null;
      state.claimedSignature = null;
      state.refreshToken += 1;
      state.health = null;
      state.error = 'offline';
      emit();
    }
    function abortInFlight() {
      for (const key of ['pollAbort', 'claimAbort', 'refreshAbort', 'authAbort']) {
        const ctrl = state[key];
        if (ctrl && typeof ctrl.abort === 'function') {
          try { ctrl.abort() } catch (_) { /* ignore */ }
        }
        state[key] = null;
      }
    }
    function goOnline() {
      state.online = true;
      state.error = null;
      emit();
      if (state.monitor) void pollState();
    }
    function isDocumentVisible() {
      return typeof document !== 'undefined' && !!document && document.visibilityState === 'visible';
    }
    function onVisibilityChange() {
      if (!isDocumentVisible()) return;
      if (!state.monitor || state.online === false) return;
      void pollState();
    }
    function bindVisibility() {
      if (state.docListening) return;
      if (typeof document === 'undefined' || !document || typeof document.addEventListener !== 'function') return;
      state.docListening = true;
      state.onVisibilityChange = onVisibilityChange;
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    function unbindVisibility() {
      if (!state.docListening) return;
      if (typeof document !== 'undefined' && document && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', state.onVisibilityChange);
      }
      state.docListening = false;
      state.onVisibilityChange = null;
    }
    function bindWindow() {
      if (!state.listening && typeof window !== 'undefined' && window && typeof window.addEventListener === 'function') {
        state.listening = true;
        state.onOffline = goOffline;
        state.onOnline = goOnline;
        window.addEventListener('offline', goOffline);
        window.addEventListener('online', goOnline);
      }
      bindVisibility();
    }
    function unbindWindow() {
      if (state.listening) {
        if (typeof window !== 'undefined' && window && typeof window.removeEventListener === 'function') {
          window.removeEventListener('offline', state.onOffline);
          window.removeEventListener('online', state.onOnline);
        }
        state.listening = false;
        state.onOffline = null;
        state.onOnline = null;
      }
      unbindVisibility();
    }
    function startMonitor() {
      ensureQuotaStyles();
      state.online = !(typeof navigator !== 'undefined' && navigator && navigator.onLine === false);
      state.monitor = true;
      bindWindow();
      void pollState();
      return stopMonitor;
    }
    function stopMonitor() {
      removeQuotaStyles();
      state.monitor = false;
      clearTimer();
      unbindWindow();
      abortInFlight();
      state.claiming = false;
      state.claimSignature = null;
      state.claimedSignature = null;
    }
    function reset() {
      stopMonitor();
      state.generation += 1;
      state.authEpoch += 1;
      state.snapshotSeq = 0;
      state.refreshToken = 0;
      state.authToken = 0;
      state.authPending = null;
      state.snapshot = null;
      state.health = null;
      state.alerts = [];
      state.dismissed.clear();
      state.dismissedDay = null;
      state.error = null;
      state.claiming = false;
      state.claimToken += 1;
      state.claimSignature = null;
      state.claimedSignature = null;
      state.online = true;
      state.panelMode = null;
      state.timer = null;
      state.pollAbort = null;
      state.pollToken = 0;
      state.claimAbort = null;
      state.refreshAbort = null;
      state.authAbort = null;
      state.refreshing = false;
      state.listening = false;
      state.onOffline = null;
      state.onOnline = null;
      state.docListening = false;
      state.onVisibilityChange = null;
      listeners.clear();
      emit();
    }
    function setNow(now) {
      if (typeof now === 'function') state.now = now;
      else if (typeof now === 'number' && Number.isFinite(now)) state.now = function () { return now };
    }

    // A claim is an old response until proven otherwise: the alert is rendered only if the
    // CURRENT trusted snapshot still says the same source is red with the same gap/free amounts.
    // A red budget is arithmetically consistent when free <= 0 and gap === -free. In particular
    // 0.00 free / 0.00 gap is a real red breach (the safety line itself), not "no alert".
    function isConsistentRedBudget(budget) {
      if (!budget || typeof budget !== 'object') return false;
      if (budget.level !== 'red') return false;
      if (typeof budget.gapCents !== 'number' || !Number.isFinite(budget.gapCents) || budget.gapCents < 0) return false;
      if (typeof budget.freeCents !== 'number' || !Number.isFinite(budget.freeCents) || budget.freeCents > 0) return false;
      return budget.gapCents === -budget.freeCents;
    }
    function redAlertSignature(hostState) {
      if (!hostState || typeof hostState !== 'object' || !Array.isArray(hostState.sources)) return '';
      const parts = [];
      hostState.sources.forEach(function (source) {
        if (!source || typeof source.id !== 'string' || !source.id || source.authorized !== true) return;
        const budget = source.budget;
        if (!isConsistentRedBudget(budget)) return;
        if (typeof budget.currency !== 'string' || !budget.currency) return;
        parts.push([source.id, budget.gapCents, budget.freeCents, budget.currency].join(':'));
      });
      parts.sort();
      if (parts.length === 0) return '';
      return String(hostState.today || '') + '|' + parts.join('|');
    }
    function validAlert(alert, responseToday, hostState) {
      if (!alert || typeof alert !== 'object') return false;
      if (state.alertsEnabled === false) return false;
      if (!hostState || typeof hostState !== 'object' || hostState.alertsEnabled === false) return false;
      if (!Array.isArray(hostState.sources)) return false;
      if (alert.level !== 'red') return false;
      if (typeof alert.sourceId !== 'string' || !alert.sourceId) return false;
      if (typeof alert.today !== 'string' || !alert.today) return false;
      if (alert.today !== responseToday) return false;
      if (!hostState || hostState.today !== alert.today) return false;
      if (typeof alert.period !== 'string' || alert.period !== alert.today.slice(0, 7)) return false;
      if (typeof alert.gapCents !== 'number' || !Number.isFinite(alert.gapCents)) return false;
      if (typeof alert.freeCents !== 'number' || !Number.isFinite(alert.freeCents)) return false;
      const source = hostState.sources.find(function (s) { return s && s.id === alert.sourceId });
      if (!source || source.authorized !== true) return false;
      if (validateBudget(hostState, source, getNow()) === null) return false;
      const budget = source.budget;
      if (!isConsistentRedBudget(budget)) return false;
      if (typeof budget.gapCents !== 'number' || !Number.isFinite(budget.gapCents)) return false;
      if (typeof budget.freeCents !== 'number' || !Number.isFinite(budget.freeCents)) return false;
      // Amounts in a late claim response must match the current budget; the overlay also renders
      // from the current budget, never from stale claim fields.
      if (alert.gapCents !== budget.gapCents) return false;
      if (alert.freeCents !== budget.freeCents) return false;
      if (typeof alert.currency !== 'string' || !alert.currency) return false;
      if (typeof budget.currency !== 'string' || !budget.currency) return false;
      if (alert.currency !== budget.currency) return false;
      return true;
    }
    function alertKey(alert) {
      return [alert.sourceId, alert.today, alert.period, alert.level, alert.reason, alert.gapCents].join('|');
    }
    function doClaim(gen) {
      if (gen !== state.generation) return Promise.resolve();
      const host = state.snapshot;
      if (!host || host.ok !== true || host.trusted !== true || host.phase !== 'active') return Promise.resolve();
      if (state.alertsEnabled === false || host.alertsEnabled === false) return Promise.resolve();
      // Background tabs still refresh their snapshot but never consume alerts; only a proven
      // visible document may POST /alerts/claim. Hidden/undeclared is neither unknown nor recovery.
      if (!isDocumentVisible()) return Promise.resolve();
      if (state.claiming) return Promise.resolve();
      const signature = redAlertSignature(host);
      if (!signature) return Promise.resolve();
      if (state.claimedSignature === signature) return Promise.resolve();
      state.claiming = true;
      state.claimSignature = signature;
      state.claimedSignature = signature;
      const token = ++state.claimToken;
      emit();
      let claimCtrl = null;
      try { if (typeof AbortController === 'function') claimCtrl = new AbortController() } catch (_) { claimCtrl = null }
      state.claimAbort = claimCtrl;
      return fetch(API + '/alerts/claim', {
        method: 'POST',
        headers: { 'content-type': 'application/json', [PLUGIN_HEADER]: PLUGIN_VALUE },
        body: '{}',
        signal: claimCtrl ? claimCtrl.signal : undefined,
      }).then(function (res) { return res.json().catch(function () { return null }).then(function (json) { return { res: res, json: json } }) }).then(function (out) {
        if (gen !== state.generation) return;
        if (state.claimToken !== token) return;
        if (!out.res.ok || !out.json || out.json.ok !== true) {
          state.error = (out.json && out.json.error && out.json.error.code) || 'claim-failed';
          if (state.claimedSignature === signature) state.claimedSignature = null;
          return;
        }
        const hostState = state.snapshot;
        if (!hostState || hostState.trusted !== true || hostState.ok !== true) return;
        // Re-check alertsEnabled at the moment the claim lands: a refresh/poll may have disabled alerts while this claim was in flight.
        if (state.alertsEnabled === false || hostState.alertsEnabled === false) return;
        const today = typeof out.json.today === 'string' ? out.json.today : hostState.today;
        const incoming = Array.isArray(out.json.alerts) ? out.json.alerts : [];
        const producedAt = getNow();
        if (!Number.isFinite(producedAt)) return;
        const fresh = [];
        incoming.forEach(function (alert) {
          if (!validAlert(alert, today, hostState)) return;
          const key = alertKey(alert);
          if (state.dismissed.has(key) && state.dismissed.get(key) === alert.today) return;
          fresh.push(alert);
        });
        if (fresh.length === 0) {
          // An empty/mismatched/dismissed claim response is not proof that the red interval has
          // been consumed for this client; allow a later poll to claim again.
          if (state.claimedSignature === signature) state.claimedSignature = null;
          return;
        }
        const merged = state.alerts.slice();
        const seen = new Set(merged.map(alertKey));
        fresh.forEach(function (alert) {
          const key = alertKey(alert);
          if (!seen.has(key)) { seen.add(key); merged.push(alert) }
        });
        state.alerts = merged;
        emit();
      }).catch(function () {
        /* claim failure never shows stale or made-up alerts */
        if (gen === state.generation && state.claimToken === token && state.claimedSignature === signature) state.claimedSignature = null;
      }).then(function () {
        if (gen === state.generation && state.claimToken === token) {
          state.claiming = false;
          if (state.claimAbort === claimCtrl) state.claimAbort = null;
          emit();
        }
      });
    }

    function acceptHostState(host) {
      // Every accepted host state advances the snapshot sequence. Polls capture the sequence at
      // issue time and are accepted only if no newer read or strong completion happened since.
      state.snapshotSeq += 1;
      state.health = null;
      if (!host || typeof host !== 'object' || host.ok !== true || host.trusted !== true || host.phase !== 'active') {
        state.snapshot = null;
        state.alerts = [];
        clearTimer();
        state.error = 'untrusted';
        invalidateClaims();
        invalidateAuth();
        emit();
        return false;
      }
      state.snapshot = host;
      state.error = null;
      state.alertsEnabled = host.alertsEnabled !== false;
      if (state.dismissedDay !== host.today) {
        state.dismissed.clear();
        state.dismissedDay = host.today;
      }
      // A dismissed alert stays suppressed across unknown/stale/offline/revoked observations.
      // Only THIS accepted, trusted, fresh snapshot proving the same source recovered to a
      // usable non-stale trustworthy green/yellow budget clears that source's dismissed entries.
      validEntries(host, getNow()).forEach(function (entry) {
        if (entry.budget.level !== 'green' && entry.budget.level !== 'yellow') return;
        const prefix = entry.source.id + '|';
        Array.from(state.dismissed.keys()).forEach(function (key) {
          if (key.indexOf(prefix) === 0) state.dismissed.delete(key);
        });
      });
      if (host.alertsEnabled === false) {
        state.alerts = [];
        invalidateClaims();
      } else {
        const nextSignature = redAlertSignature(host);
        if (state.claiming && state.claimSignature !== nextSignature) {
          // The red set moved on (for example the source recovered to green): void the in-flight
          // claim so its late response/finally can neither land an old gap nor clear the new claim.
          invalidateClaims();
        }
        if (!state.claiming && state.claimedSignature !== null && state.claimedSignature !== nextSignature) {
          // Leaving a red interval (or moving to a different red amount) ends the dedupe window;
          // only the same still-current red interval suppresses repeated visible claims.
          state.claimedSignature = null;
        }
        state.alerts = state.alerts.filter(function (alert) {
          return alert && alert.today === host.today && !state.dismissed.has(alertKey(alert)) && validAlert(alert, host.today, host);
        });
      }
      scheduleNext(host);
      emit();
      if (host.alertsEnabled !== false) void doClaim(state.generation);
      return true;
    }

    function hostErrorCode(json) {
      const raw = json && typeof json === 'object' ? json.error : undefined;
      if (typeof raw === 'string') return safeHealthCode(raw);
      if (raw && typeof raw === 'object') return safeHealthCode(raw.code);
      return null;
    }
    function failStateRead(code) {
      state.snapshot = null;
      state.health = null;
      state.alerts = [];
      clearTimer();
      state.snapshotSeq += 1;
      invalidateClaims();
      invalidateAuth();
      state.error = code || 'state-failed';
      emit();
    }
    function pollState() {
      if (state.online === false) return Promise.resolve(getSnapshot());
      const gen = state.generation;
      const token = ++state.pollToken;
      const seq = ++state.snapshotSeq;
      if (state.pollAbort) { try { state.pollAbort.abort() } catch (_) { /* ignore */ } }
      let ctrl = null;
      try { if (typeof AbortController === 'function') ctrl = new AbortController() } catch (_) { ctrl = null }
      const owner = ctrl || {};
      state.pollAbort = owner;
      const signal = ctrl ? ctrl.signal : undefined;
      const request = fetch(API + '/state', {
        method: 'GET',
        headers: { [PLUGIN_HEADER]: PLUGIN_VALUE },
        cache: 'no-store',
        signal: signal,
      });
      return request.then(function (res) {
        return res.json().catch(function () { return null }).then(function (json) { return { res: res, json: json } });
      }).then(function (out) {
        if (gen !== state.generation || token !== state.pollToken || seq !== state.snapshotSeq) return getSnapshot();
        const res = out.res;
        const json = out.json;
        if (!res.ok) {
          const status = Number.isFinite(res.status) && res.status >= 100 && res.status <= 599 ? res.status : null;
          failStateRead(hostErrorCode(json) || (status ? 'http-' + status : 'state-failed'));
          return getSnapshot();
        }
        if (!json || typeof json !== 'object') {
          failStateRead('invalid-json');
          return getSnapshot();
        }
        const host = json.state && typeof json.state === 'object' && typeof json.state.phase === 'string' ? json.state : json;
        rememberPanelMode(host);
        const health = parseUnavailableHealth(host);
        if (health) {
          acceptUnavailableHealth(health);
          return getSnapshot();
        }
        if (json.ok === false) {
          failStateRead(hostErrorCode(json) || 'state-failed');
          return getSnapshot();
        }
        acceptHostState(host);
        return getSnapshot();
      }).catch(function (err) {
        if (gen !== state.generation || token !== state.pollToken || seq !== state.snapshotSeq) return getSnapshot();
        if (err && err.name === 'AbortError') return getSnapshot();
        failStateRead('network');
        return getSnapshot();
      }).then(function (value) {
        if (state.pollAbort === owner) state.pollAbort = null;
        return value;
      });
    }

    function refreshNow(reason) {
      const gen = state.generation;
      const host = state.snapshot;
      if (state.online === false || !host || host.ok !== true || host.trusted !== true || host.phase !== 'active') {
        return Promise.resolve({ ok: false, error: { code: 'no-trusted-state' } });
      }
      if (state.refreshing) return Promise.resolve({ ok: false, error: { code: 'busy' } });
      state.refreshing = true;
      const token = ++state.refreshToken;
      // A refresh is a strong read: starting it and completing it (success or failure) advance the
      // snapshot sequence, rejecting every poll issued before that barrier.
      state.snapshotSeq += 1;
      let refreshCtrl = null;
      try { if (typeof AbortController === 'function') refreshCtrl = new AbortController() } catch (_) { refreshCtrl = null }
      state.refreshAbort = refreshCtrl;
      return fetch(API + '/refresh', {
        method: 'POST',
        headers: { 'content-type': 'application/json', [PLUGIN_HEADER]: PLUGIN_VALUE },
        body: JSON.stringify({ reason: reason || 'manual' }),
        signal: refreshCtrl ? refreshCtrl.signal : undefined,
      }).then(function (res) {
        return res.json().catch(function () { return null }).then(function (json) { return { res: res, json: json } });
      }).then(function (out) {
        if (gen !== state.generation || state.refreshToken !== token) return { ok: false, error: { code: 'stale-response' } };
        if (!out.res.ok || !out.json || out.json.ok !== true) {
          const raw = out.json && out.json.error;
          const code = typeof raw === 'string' ? raw : (raw && raw.code) || 'refresh-failed';
          // Knowing the fresh state failed: drop the old snapshot/display instead of presenting stale numbers.
          state.snapshot = null;
          state.health = null;
          state.alerts = [];
          state.error = code;
          clearTimer();
          state.snapshotSeq += 1;
          invalidateClaims();
          invalidateAuth();
          emit();
          return { ok: false, error: (raw && typeof raw === 'object') ? raw : { code: code } };
        }
        const next = out.json.state;
        if (!acceptHostState(next)) {
          return { ok: false, error: { code: 'untrusted' } };
        }
        return { ok: true, result: out.json.result, state: state.snapshot };
      }).catch(function (err) {
        if (gen !== state.generation || state.refreshToken !== token) return { ok: false, error: { code: 'stale-response' } };
        const aborted = err && err.name === 'AbortError';
        state.snapshot = null;
        state.health = null;
        state.alerts = [];
        state.error = aborted ? 'aborted' : 'network';
        clearTimer();
        state.snapshotSeq += 1;
        invalidateClaims();
        invalidateAuth();
        emit();
        return { ok: false, error: { code: aborted ? 'aborted' : 'network', message: String(err && err.message ? err.message : err) } };
      }).then(function (result) {
        if (state.refreshToken === token) {
          if (state.refreshAbort === refreshCtrl) state.refreshAbort = null;
          state.refreshing = false;
        }
        return result;
      });
    }

    // Explicit overview retry for the unavailable/error placeholder. It re-reads GET /state
    // (never posts /refresh without a trusted active snapshot) and keeps the existing timers.
    function retryQuotaRead() {
      if (state.online === false) return Promise.resolve(getSnapshot());
      return pollState();
    }

    function dismissAlert(alert) {
      if (!alert) return;
      const key = alertKey(alert);
      state.dismissed.set(key, alert.today);
      state.alerts = state.alerts.filter(function (a) { return alertKey(a) !== key });
      emit();
    }

    // Explicit re-read requested from the authorization dialog. It is a real GET /state that
    // participates in the snapshot sequence: a successful read supersedes older polls, while a
    // failed read leaves the frozen dialog/digest untouched so the user can retry deliberately.
    function rereadStateForAuth() {
      if (state.online === false) return Promise.resolve({ ok: false, code: 'offline' });
      const gen = state.generation;
      const token = ++state.pollToken;
      const seq = ++state.snapshotSeq;
      if (state.pollAbort && typeof state.pollAbort.abort === 'function') {
        try { state.pollAbort.abort() } catch (_) { /* ignore */ }
      }
      let ctrl = null;
      try { if (typeof AbortController === 'function') ctrl = new AbortController() } catch (_) { ctrl = null }
      const owner = ctrl || {};
      state.pollAbort = owner;
      return fetch(API + '/state', {
        method: 'GET',
        headers: { [PLUGIN_HEADER]: PLUGIN_VALUE },
        cache: 'no-store',
        signal: ctrl ? ctrl.signal : undefined,
      }).then(function (res) {
        return res.json().catch(function () { return null }).then(function (json) { return { res: res, json: json } });
      }).then(function (out) {
        if (gen !== state.generation || token !== state.pollToken || seq !== state.snapshotSeq) return { ok: false, code: 'stale-response' };
        if (!out.res.ok || !out.json || out.json.ok === false) {
          const code = (out.json && out.json.error && out.json.error.code) || 'state-failed';
          failRereadClosed(code);
          return { ok: false, code: code };
        }
        const host = out.json.state && typeof out.json.state === 'object' && typeof out.json.state.phase === 'string' ? out.json.state : out.json;
        if (!host || typeof host !== 'object' || host.ok !== true || host.trusted !== true || host.phase !== 'active') {
          failRereadClosed('untrusted');
          return { ok: false, code: 'untrusted' };
        }
        if (!acceptHostState(host)) return { ok: false, code: 'untrusted' };
        return { ok: true, state: state.snapshot };
      }).catch(function (err) {
        if (gen !== state.generation || token !== state.pollToken || seq !== state.snapshotSeq) return { ok: false, code: 'stale-response' };
        const aborted = err && err.name === 'AbortError';
        const code = aborted ? 'aborted' : 'network';
        failRereadClosed(code);
        return { ok: false, code: code, message: String(err && err.message ? err.message : err) };
      }).then(function (result) {
        if (state.pollAbort === owner) state.pollAbort = null;
        return result;
      });
    }
    // A failed explicit re-read is treated like any other failed state read: old numbers, rows and
    // alerts are dropped and in-flight claims are voided. The authorization epoch is deliberately
    // NOT advanced so the frozen confirmation stays visible for a deliberate retry.
    function failRereadClosed(code) {
      state.snapshot = null;
      state.health = null;
      state.alerts = [];
      clearTimer();
      state.snapshotSeq += 1;
      invalidateClaims();
      state.error = code || 'state-failed';
      emit();
    }

    // ------------------------------------------------------------------ settings view
    function formFromSettings(settings) {
      const s = settings && typeof settings === 'object' ? settings : {};
      return {
        monthlyBudget: centsToYuanInput(s.monthlyBudgetCents),
        dailyGuarantee: centsToYuanInput(s.dailyGuaranteeCents),
        yellowBuffer: centsToYuanInput(s.yellowBufferCents),
        personalLimit: s.personalLimitCents === null || s.personalLimitCents === undefined ? '' : centsToYuanInput(s.personalLimitCents),
        guaranteeModels: Array.isArray(s.guaranteeModels) ? s.guaranteeModels.join('\n') : '',
        sessionPanelMode: validPanelMode(s.sessionPanelMode) || 'compact',
        showComposer: s.showComposer !== false,
        alertsEnabled: s.alertsEnabled !== false,
      };
    }
    function parseForm(form) {
      const errors = [];
      function money(label, raw, allowEmpty) {
        const text = String(raw == null ? '' : raw).trim();
        if (allowEmpty && text === '') return null;
        const cents = yuanToCents(text);
        if (cents === null) { errors.push(label + ' 金额格式无效（最多两位小数）'); return null }
        return cents;
      }
      const out = {
        monthlyBudgetCents: money('月预算', form.monthlyBudget, false),
        dailyGuaranteeCents: money('当日保底', form.dailyGuarantee, false),
        yellowBufferCents: money('黄色缓冲', form.yellowBuffer, false),
        personalLimitCents: money('个人上限', form.personalLimit, true),
        guaranteeModels: parseModelsText(form.guaranteeModels),
        sessionPanelMode: validPanelMode(form.sessionPanelMode) || 'compact',
        showComposer: form.showComposer === true,
        alertsEnabled: form.alertsEnabled === true,
      };
      if (out.monthlyBudgetCents !== null && out.monthlyBudgetCents <= 0) errors.push('月预算必须大于 0');
      if (out.personalLimitCents !== null && out.personalLimitCents <= 0) errors.push('个人上限必须大于 0 或留空');
      if (!validPanelMode(form.sessionPanelMode)) errors.push('会话面板显示方式无效');
      return { value: out, errors: errors };
    }
    function buildPatch(form, baseForm) {
      const next = parseForm(form);
      if (next.errors.length > 0) return { patch: null, errors: next.errors };
      const base = parseForm(baseForm);
      const patch = {};
      const k = next.value;
      const b = base.value;
      ['monthlyBudgetCents', 'dailyGuaranteeCents', 'yellowBufferCents', 'personalLimitCents'].forEach(function (key) {
        if (k[key] !== b[key]) patch[key] = k[key];
      });
      if (JSON.stringify(k.guaranteeModels) !== JSON.stringify(b.guaranteeModels)) patch.guaranteeModels = k.guaranteeModels;
      ['sessionPanelMode', 'showComposer', 'alertsEnabled'].forEach(function (key) {
        if (k[key] !== b[key]) patch[key] = k[key];
      });
      return { patch: patch, errors: [] };
    }
    function requestErrorText(error, fallback) {
      if (error && typeof error === 'object') {
        const code = error.code ? '[' + error.code + '] ' : '';
        let msg = error.message || '';
        if (error.code === 'revision-conflict') {
          msg = msg || '配置修订已被其他窗口更新，当前草稿未保存；请重新加载后再保存。';
          if (error.currentRevision) msg += '（当前修订 ' + error.currentRevision + '）';
        }
        return code + (msg || fallback || '保存失败');
      }
      return fallback || '保存失败';
    }

    function QuotaSettingsSection() {
      const envPair = React.useState(null);
      const env = envPair[0];
      const setEnv = envPair[1];
      const formPair = React.useState(null);
      const form = formPair[0];
      const setForm = formPair[1];
      const basePair = React.useState(null);
      const baseForm = basePair[0];
      const setBaseForm = basePair[1];
      const statusPair = React.useState({ busy: false, error: '', notice: '', refreshRequired: false });
      const status = statusPair[0];
      const setStatus = statusPair[1];
      const snap = useQuotaSnapshot();
      const authConfirmPair = React.useState(null);
      const authConfirm = authConfirmPair[0];
      const setAuthConfirm = authConfirmPair[1];
      const authStatusPair = React.useState({ busy: false, error: '', notice: '', needsReconfirm: false });
      const authStatus = authStatusPair[0];
      const setAuthStatus = authStatusPair[1];

      const load = React.useCallback(function (manual) {
        setStatus(function (s) { return Object.assign({}, s, { busy: true, error: '', notice: '' }) });
        return fetch(SETTINGS_API + '?id=' + FEATURE_ID, { method: 'GET', cache: 'no-store' }).then(function (res) {
          return res.json().catch(function () { return null }).then(function (json) { return { res: res, json: json } });
        }).then(function (out) {
          if (!out.res.ok || !out.json || out.json.ok !== true) {
            const err = out.json && out.json.error ? out.json.error : { code: 'load-failed', message: 'HTTP ' + out.res.status };
            setStatus(function (s) { return Object.assign({}, s, { busy: false, error: requestErrorText(err, '读取配置失败'), notice: '' }) });
            return;
          }
          const value = out.json.value || {};
          const nextForm = formFromSettings(value.settings);
          setEnv(value);
          setForm(nextForm);
          setBaseForm(Object.assign({}, nextForm));
          setStatus(function (s) {
            return Object.assign({}, s, { busy: false, error: '', notice: manual ? '已重新载入已保存的配置' : '', refreshRequired: value.refreshRequired === true });
          });
        }).catch(function (err) {
          setStatus(function (s) { return Object.assign({}, s, { busy: false, error: requestErrorText({ code: 'network', message: String(err && err.message ? err.message : err) }, '读取配置失败'), notice: '' }) });
        });
      }, []);
      React.useEffect(function () { void load(false) }, [load]);

      function updateField(name, value) {
        setForm(function (prev) { return Object.assign({}, prev, { [name]: value }) });
      }

      function postAction(action, body, successNotice) {
        if (status.busy || !env) return Promise.resolve();
        setStatus(function (s) { return Object.assign({}, s, { busy: true, error: '', notice: '' }) });
        return fetch(SETTINGS_API, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(Object.assign({ id: FEATURE_ID, action: action }, body)),
        }).then(function (res) {
          return res.json().catch(function () { return null }).then(function (json) { return { res: res, json: json } });
        }).then(function (out) {
          if (!out.res.ok || !out.json || out.json.ok !== true) {
            const err = out.json && out.json.error ? out.json.error : { code: 'write-failed', message: 'HTTP ' + out.res.status };
            // Conflict: keep the user's draft, the old baseline, and the error; never retry or reload automatically.
            setStatus(function (s) { return Object.assign({}, s, { busy: false, error: requestErrorText(err), notice: '' }) });
            return;
          }
          const value = out.json.value || {};
          const nextForm = formFromSettings(value.settings);
          const refreshRequired = value.refreshRequired === true;
          setEnv(value);
          setForm(nextForm);
          setBaseForm(Object.assign({}, nextForm));
          setStatus(function (s) {
            return Object.assign({}, s, { busy: false, error: '', notice: successNotice + (refreshRequired ? '（已生效，界面建议刷新）' : ''), refreshRequired: refreshRequired });
          });
        }).catch(function (err) {
          setStatus(function (s) { return Object.assign({}, s, { busy: false, error: requestErrorText({ code: 'network', message: String(err && err.message ? err.message : err) }), notice: '' }) });
        });
      }

      function save() {
        if (status.busy || !form || !baseForm || !env) return Promise.resolve();
        const built = buildPatch(form, baseForm);
        if (built.errors && built.errors.length > 0) {
          setStatus(function (s) { return Object.assign({}, s, { error: built.errors.join('；'), notice: '' }) });
          return Promise.resolve();
        }
        if (!built.patch || Object.keys(built.patch).length === 0) {
          setStatus(function (s) { return Object.assign({}, s, { error: '', notice: '没有未保存的修改' }) });
          return Promise.resolve();
        }
        return postAction('update', { patch: built.patch, expectedRevision: env.revision }, '已保存');
      }
      function resetAll() {
        if (status.busy || !env) return Promise.resolve();
        return postAction('reset', { expectedRevision: env.revision }, '已恢复默认配置');
      }
      function reload() {
        if (status.busy) return Promise.resolve();
        return load(true);
      }

      function openAuthorize(sourceId) {
        if (authBusyNow()) return;
        const host = state.snapshot;
        if (state.online === false || !host || host.ok !== true || host.trusted !== true || host.phase !== 'active') return;
        const src = Array.isArray(host.sources) ? host.sources.find(function (x) { return x && x.id === sourceId }) : null;
        if (!src || src.authorized === true) return;
        const digest = typeof src.bindingDigest === 'string' ? src.bindingDigest : '';
        if (!BINDING_DIGEST_PATTERN.test(digest)) {
          setAuthStatus({ busy: false, error: '[binding-digest-unavailable] 当前来源缺少可确认的声明摘要', notice: '', needsReconfirm: false });
          return;
        }
        // Freeze exactly what the user is looking at now: source, label, digest and the auth epoch.
        setAuthConfirm({ sourceId: sourceId, label: String(src.label || sourceId), bindingDigest: digest, epoch: state.authEpoch });
        setAuthStatus({ busy: false, error: '', notice: '', needsReconfirm: false });
      }
      function closeAuthDialog() {
        if (authBusyNow()) return;
        setAuthConfirm(null);
        setAuthStatus({ busy: false, error: '', notice: '', needsReconfirm: false });
      }
      function confirmAuthorize(conf) {
        if (!conf || authBusyNow()) return Promise.resolve();
        if (conf.epoch !== state.authEpoch || state.online === false) return Promise.resolve();
        const gen = state.generation;
        let ctrl = null;
        try { if (typeof AbortController === 'function') ctrl = new AbortController() } catch (_) { ctrl = null }
        state.authAbort = ctrl;
        const op = beginAuthOp();
        setAuthStatus({ busy: true, error: '', notice: '', needsReconfirm: false });
        return fetch(API + '/authorize', {
          method: 'POST',
          headers: { 'content-type': 'application/json', [PLUGIN_HEADER]: PLUGIN_VALUE },
          body: JSON.stringify({ sourceId: conf.sourceId, expectedBinding: conf.bindingDigest }),
          signal: ctrl ? ctrl.signal : undefined,
        }).then(function (res) {
          return res.json().catch(function () { return null }).then(function (json) { return { res: res, json: json } });
        }).then(function (out) {
          if (!isCurrentAuthOp(op) || gen !== state.generation || conf.epoch !== state.authEpoch) return;
          if (!out.res.ok || !out.json || out.json.ok !== true) {
            const raw = out.json && out.json.error;
            const code = typeof raw === 'string' ? raw : (raw && raw.code) || 'authorization-failed';
            const needsReconfirm = code === 'binding-mismatch' || code === 'expected-binding-required';
            const message = needsReconfirm
              ? '[binding-mismatch] 数据源声明已变化，原确认未生效；请重新读取摘要并再次确认。'
              : '[' + code + '] 授权失败，请稍后重试。';
            // Never substitute the background digest or retry automatically: the user must reconfirm explicitly.
            setAuthStatus({ busy: false, error: message, notice: '', needsReconfirm: needsReconfirm });
            return;
          }
          const accepted = acceptHostState(out.json.state);
          if (!accepted) {
            setAuthConfirm(null);
            setAuthStatus({ busy: false, error: '[untrusted] 授权回包状态不可信，已清空显示。', notice: '', needsReconfirm: false });
            return;
          }
          setAuthConfirm(null);
          setAuthStatus({ busy: false, error: '', notice: '授权成功，已刷新数据源状态。', needsReconfirm: false });
        }).catch(function (err) {
          if (!isCurrentAuthOp(op) || gen !== state.generation || conf.epoch !== state.authEpoch) return;
          if (err && err.name === 'AbortError') return;
          setAuthStatus({ busy: false, error: '[network] 授权请求失败：' + String(err && err.message ? err.message : err), notice: '', needsReconfirm: false });
        }).then(function () {
          if (state.authAbort === ctrl) state.authAbort = null;
          endAuthOp(op);
        });
      }
      function revokeSource(sourceId) {
        if (authBusyNow() || state.online === false) return Promise.resolve();
        const gen = state.generation;
        const epoch = state.authEpoch;
        let ctrl = null;
        try { if (typeof AbortController === 'function') ctrl = new AbortController() } catch (_) { ctrl = null }
        state.authAbort = ctrl;
        const op = beginAuthOp();
        setAuthStatus({ busy: true, error: '', notice: '', needsReconfirm: false });
        return fetch(API + '/revoke', {
          method: 'POST',
          headers: { 'content-type': 'application/json', [PLUGIN_HEADER]: PLUGIN_VALUE },
          body: JSON.stringify({ sourceId: sourceId }),
          signal: ctrl ? ctrl.signal : undefined,
        }).then(function (res) {
          return res.json().catch(function () { return null }).then(function (json) { return { res: res, json: json } });
        }).then(function (out) {
          if (!isCurrentAuthOp(op) || gen !== state.generation || epoch !== state.authEpoch) return;
          if (!out.res.ok || !out.json || out.json.ok !== true) {
            const raw = out.json && out.json.error;
            const code = typeof raw === 'string' ? raw : (raw && raw.code) || 'revoke-failed';
            setAuthStatus({ busy: false, error: '[' + code + '] 撤销授权失败，请稍后重试。', notice: '', needsReconfirm: false });
            return;
          }
          setAuthConfirm(null);
          if (acceptHostState(out.json.state)) {
            setAuthStatus({ busy: false, error: '', notice: '已撤销授权，相关额度显示已清除。', needsReconfirm: false });
          } else {
            setAuthStatus({ busy: false, error: '', notice: '', needsReconfirm: false });
          }
        }).catch(function (err) {
          if (!isCurrentAuthOp(op) || gen !== state.generation || epoch !== state.authEpoch) return;
          if (err && err.name === 'AbortError') return;
          setAuthStatus({ busy: false, error: '[network] 撤销授权失败：' + String(err && err.message ? err.message : err), notice: '', needsReconfirm: false });
        }).then(function () {
          if (state.authAbort === ctrl) state.authAbort = null;
          endAuthOp(op);
        });
      }
      function rereadForAuth(conf) {
        if (!conf || authBusyNow() || state.online === false) return Promise.resolve();
        if (conf.epoch !== state.authEpoch) return Promise.resolve();
        const op = beginAuthOp();
        setAuthStatus({ busy: true, error: '', notice: '', needsReconfirm: true });
        return rereadStateForAuth().then(function (out) {
          if (!isCurrentAuthOp(op) || op.epoch !== state.authEpoch || op.gen !== state.generation) return;
          if (!out || out.ok !== true) {
            const code = (out && out.code) || 'state-failed';
            // Keep the frozen digest and the dialog; only an explicit retry may read again.
            setAuthStatus({ busy: false, error: '[' + code + '] 重新读取数据源状态失败，未更换当前摘要；请稍后重试。', notice: '', needsReconfirm: true });
            return;
          }
          const fresh = state.snapshot;
          const src = fresh && Array.isArray(fresh.sources) ? fresh.sources.find(function (x) { return x && x.id === conf.sourceId }) : null;
          if (!src) {
            setAuthStatus({ busy: false, error: '[source-not-found] 重新读取后未找到该数据源，未更换当前摘要。', notice: '', needsReconfirm: true });
            return;
          }
          if (src.authorized === true) {
            setAuthConfirm(null);
            setAuthStatus({ busy: false, error: '', notice: '数据源已授权，无需再次确认。', needsReconfirm: false });
            return;
          }
          const digest = typeof src.bindingDigest === 'string' ? src.bindingDigest : '';
          if (!BINDING_DIGEST_PATTERN.test(digest)) {
            setAuthStatus({ busy: false, error: '[binding-digest-unavailable] 重新读取后来源仍缺少可确认的声明摘要。', notice: '', needsReconfirm: true });
            return;
          }
          // Only a successful fresh read replaces what the user sees; they must still confirm explicitly.
          setAuthConfirm({ sourceId: conf.sourceId, label: String(src.label || conf.sourceId), bindingDigest: digest, epoch: state.authEpoch });
          setAuthStatus({ busy: false, error: '', notice: '', needsReconfirm: false });
        }).catch(function (err) {
          if (!isCurrentAuthOp(op) || op.epoch !== state.authEpoch || op.gen !== state.generation) return;
          setAuthStatus({ busy: false, error: '[network] 重新读取数据源状态失败，未更换当前摘要：' + String(err && err.message ? err.message : err), notice: '', needsReconfirm: true });
        }).then(function () {
          endAuthOp(op);
        });
      }

      const hostSnap = snap.state;
      const authBusy = authBusyNow();
      const snapshotTrusted = state.online !== false && !!hostSnap && hostSnap.ok === true && hostSnap.trusted === true && hostSnap.phase === 'active';
      // The frozen confirmation is independent from the live snapshot: a failed re-read clears
      // the snapshot but must keep the frozen basis and error visible until an explicit retry.
      const activeConf = authConfirm && authConfirm.epoch === state.authEpoch ? authConfirm : null;
      const authSources = snapshotTrusted && Array.isArray(hostSnap.sources)
        ? hostSnap.sources.filter(function (s) { return s && typeof s.id === 'string' && s.id })
        : [];

      const budgetEntries = validEntries(hostSnap, getNow());
      const authorizedSources = authSources.filter(function (s) { return s.authorized === true });
      // Host-reported healthy unavailability is kept apart from trusted budgets. It is only used
      // for the empty overview placeholder; every other surface still requires a trusted snapshot.
      const unavailableHealth = !hostSnap && state.online !== false ? (snap.health || null) : null;
      const readErrorCode = safeHealthCode(state.error) || safeHealthCode(snap.error) || 'state-failed';
      let overviewTone = 'idle';
      let overviewState = 'loading';
      let overviewText = '正在读取额度';
      let overviewDetail = '';
      let overviewReason = null;
      if (state.online === false) {
        overviewState = 'offline';
        overviewText = '已离线 · 暂停查询';
        overviewDetail = '恢复连接并取得新的可信快照后，额度与进度会重新显示。';
      } else if (unavailableHealth) {
        overviewState = 'unavailable';
        overviewReason = unavailableHealth.reason || unavailableHealth.gaps[0] || null;
        const copy = describeUnavailable(unavailableHealth);
        overviewText = copy.title;
        overviewDetail = copy.detail;
      } else if (!hostSnap && state.error === 'untrusted') {
        overviewState = 'untrusted';
        overviewText = '额度状态不可信';
        overviewDetail = '宿主返回的额度状态未通过可信校验，已隐藏所有金额与进度；可稍后重试读取。';
      } else if (!hostSnap && state.error) {
        overviewState = 'error';
        overviewReason = readErrorCode;
        overviewText = '额度读取失败';
        overviewDetail = '读取宿主额度状态失败（' + readErrorCode + '）。已隐藏所有金额与进度，请检查额度服务后重试。';
      } else if (!hostSnap) {
        overviewState = 'loading';
        overviewText = '正在读取额度';
        overviewDetail = '正在读取宿主返回的额度状态。';
      } else if (!snapshotTrusted) {
        overviewState = 'untrusted';
        overviewText = '额度状态不可信';
        overviewDetail = '宿主返回的额度状态未通过可信校验，已隐藏所有金额与进度；可稍后重试读取。';
      } else if (budgetEntries.some(function (entry) { return entry.budget.level === 'red' })) {
        overviewTone = 'red';
        overviewState = 'red';
        overviewText = '已触预警';
      } else if (budgetEntries.some(function (entry) { return entry.budget.level === 'yellow' })) {
        overviewTone = 'yellow';
        overviewState = 'yellow';
        overviewText = '接近安全线';
      } else if (budgetEntries.length > 0) {
        overviewTone = 'green';
        overviewState = 'green';
        overviewText = '额度充足';
      } else if (authSources.length === 0) {
        overviewState = 'unconfigured';
        overviewText = '尚未配置数据源';
      } else if (authorizedSources.length === 0) {
        overviewState = 'unauthorized';
        overviewText = '等待数据源授权';
      } else {
        overviewState = 'awaiting-budget';
        overviewText = '等待可信额度';
      }

      if (budgetEntries.length === 0 && !overviewDetail) {
        if (authSources.length === 0) {
          overviewDetail = '声明并配置额度数据源后，这里会显示可用额度与有效预算进度。';
        } else if (authorizedSources.length === 0) {
          overviewDetail = '核对下方数据源声明摘要并完成授权，随后会显示额度进度。';
        } else {
          overviewDetail = '收到新鲜、可信的预算快照后，这里会显示数字和进度；过期或不可信的数值不会展示。';
        }
      }

      const overviewHead = h('div', { key: 'head', className: 'dshq-overview-head' }, [
        h('div', { key: 'heading' }, [
          h('div', { key: 'eyebrow', className: 'dshq-eyebrow' }, '本月守护'),
          h('h3', { key: 'title', className: 'dshq-title' }, '额度概览'),
        ]),
        h('span', { key: 'status', className: 'dshq-badge' }, [
          h('span', { key: 'dot', className: 'dshq-badge-dot', 'aria-hidden': 'true' }),
          overviewText,
        ]),
      ]);
      let overviewBody;
      if (budgetEntries.length > 0) {
        overviewBody = h('div', { key: 'budgets', className: 'dshq-budget-list' }, budgetEntries.map(function (entry) {
          const s = entry.source;
          const b = entry.budget;
          const label = String(s.label || s.id);
          const ratio = formatRatio(b);
          const numericRatio = ratioNumber(b);
          const isRed = b.level === 'red';
          const mainAmount = isRed ? formatMoney(Math.abs(b.gapCents), b.currency) : formatMoney(b.freeCents, b.currency);
          const detail = isRed
            ? '可自由支配 ' + formatMoney(b.freeCents, b.currency) + ' · 安全线 ' + formatMoney(b.safetyLineCents, b.currency)
            : '安全线 ' + formatMoney(b.safetyLineCents, b.currency);
          return h('div', {
            key: s.id,
            className: 'dshq-budget-card dshq-tone-' + b.level,
            'data-quota-budget-card': s.id,
            'data-quota-level': b.level,
          }, [
            h('div', { key: 'head', className: 'dshq-budget-head' }, [
              h('span', { key: 'name', className: 'dshq-budget-name', title: label }, label),
              h('span', { key: 'tag', className: 'dshq-budget-tag' }, b.level === 'green' ? '正常' : b.level === 'yellow' ? '缓冲' : '预警'),
            ]),
            h('div', { key: 'main', className: 'dshq-budget-main' }, [
              h('span', { key: 'caption', className: 'dshq-budget-caption' }, isRed ? '当前缺口' : '可自由支配'),
              h('strong', { key: 'value', className: 'dshq-budget-value' }, mainAmount),
            ]),
            h('p', { key: 'status', className: 'dshq-budget-status' }, detail),
            h('div', {
              key: 'meter',
              className: 'dshq-meter',
              role: 'progressbar',
              'aria-label': label + ' 有效预算进度',
              'aria-valuemin': 0,
              'aria-valuemax': 100,
              'aria-valuenow': numericRatio === null ? undefined : numericRatio,
              'aria-valuetext': ratio,
            }, [
              h('span', { key: 'fill', className: 'dshq-meter-fill', style: { width: ratio === '—' ? '0%' : ratio } }),
            ]),
            h('div', { key: 'foot', className: 'dshq-meter-foot' }, [
              h('span', { key: 'label' }, '有效预算池'),
              h('span', { key: 'values' }, [h('strong', { key: 'ratio' }, ratio), ' 剩余 · 月预算 ' + formatMoney(b.monthlyBudgetCents, b.currency)]),
            ]),
          ]);
        }));
      } else {
        const emptyChildren = [
          h('span', { key: 'mark', className: 'dshq-empty-mark', 'aria-hidden': 'true' }),
          h('div', { key: 'copy' }, [
            h('p', { key: 'title', className: 'dshq-empty-title' }, overviewText),
            h('p', { key: 'detail', className: 'dshq-empty-copy' }, overviewDetail),
          ]),
        ];
        if (overviewState === 'unavailable' || overviewState === 'error' || overviewState === 'untrusted') {
          emptyChildren.push(h('div', { key: 'actions', className: 'dshq-empty-actions' }, [
            h('button', {
              key: 'retry',
              type: 'button',
              className: 'dshq-button dshq-button-secondary dshq-refresh dsh-quota-refresh',
              'data-quota-action': overviewState === 'unavailable' ? 'refresh-quota' : 'retry-quota',
              onClick: function () { void retryQuotaRead() },
            }, overviewState === 'unavailable' ? '刷新额度' : '重试读取'),
          ]));
        }
        overviewBody = h('div', { key: 'empty', className: 'dshq-empty' }, emptyChildren);
      }
      const overview = h('section', {
        key: 'overview',
        className: 'dshq-overview dshq-tone-' + overviewTone,
        'data-quota-overview': 'true',
        'data-quota-overview-state': overviewState,
        'data-quota-overview-reason': overviewReason || undefined,
      }, [overviewHead, overviewBody]);

      const children = [overview];
      if (!env || !form) {
        children.push(h('div', { key: 'loading', className: 'dshq-card dshq-loading', 'data-quota-loading': 'true' }, '读取配置…'));
      } else {
        const moneyFields = [
          { key: 'monthlyBudget', label: '月预算', hint: '每个自然月的可用总额', optional: false },
          { key: 'dailyGuarantee', label: '当日保底', hint: '每个工作日为 Flash 模型预留的金额', optional: false },
          { key: 'yellowBuffer', label: '黄色缓冲', hint: '进入缓冲区间时提醒，但仍可正常使用', optional: false },
          { key: 'personalLimit', label: '个人上限', hint: '个人额度上限；留空表示不设置', optional: true },
        ];
        const fields = moneyFields.map(function (f) {
          return h('label', { key: f.key, className: 'dshq-field' }, [
            h('span', { key: 'label', className: 'dshq-field-label' }, [
              f.label,
              f.optional ? h('span', { key: 'optional', className: 'dshq-field-optional' }, '可选') : null,
            ]),
            h('span', { key: 'box', className: 'dshq-input-box' }, [
              h('span', { key: 'currency', className: 'dshq-currency', 'aria-hidden': 'true' }, '¥'),
              h('input', {
                key: 'input',
                className: 'dshq-input dshq-input-money',
                'data-quota-field': f.key,
                type: 'text',
                inputMode: 'decimal',
                placeholder: f.key === 'personalLimit' ? '不设置' : '',
                'aria-label': f.label,
                value: form[f.key],
                onChange: function (e) { updateField(f.key, e.target.value) },
              }),
            ]),
            h('span', { key: 'hint', className: 'dshq-field-hint' }, f.hint),
          ]);
        });
        const modelField = h('div', { key: 'models', className: 'dshq-field dshq-field-block' }, [
          h('div', { key: 'head', className: 'dshq-field-head' }, [
            h('span', { key: 'label', className: 'dshq-field-label' }, '保底模型'),
            h('span', { key: 'hint', className: 'dshq-field-hint' }, '每行一个，也可用逗号分隔'),
          ]),
          h('textarea', {
            key: 'input',
            className: 'dshq-textarea',
            'data-quota-field': 'guaranteeModels',
            'aria-label': '保底模型',
            rows: 3,
            spellCheck: false,
            placeholder: '输入模型名称…',
            value: form.guaranteeModels,
            onChange: function (e) { updateField('guaranteeModels', e.target.value) },
          }),
        ]);
        const configHead = h('div', { key: 'head', className: 'dshq-card-head' }, [
          h('div', { key: 'cluster', className: 'dshq-heading-cluster' }, [
            h('span', { key: 'index', className: 'dshq-index' }, '01'),
            h('div', { key: 'copy' }, [
              h('h3', { key: 'title', className: 'dshq-card-title' }, '预算规则'),
              h('p', { key: 'desc', className: 'dshq-card-desc' }, '人民币元填写，保存后只写入本机额度配置。'),
            ]),
          ]),
          h('div', { key: 'meta', className: 'dshq-meta' }, [
            h('span', { key: 'source', className: 'dshq-meta-chip', 'data-quota-source': String(env.source || '') }, '配置来源：' + (env.source === 'file' ? '配置文件' : '默认值')),
            h('span', { key: 'revision', className: 'dshq-meta-chip', 'data-quota-revision': String(env.revision || '') }, '修订：' + String(env.revision || '')),
          ]),
        ]);
        const configCard = h('section', { key: 'config-card', className: 'dshq-card dshq-config-card' }, [
          configHead,
          h('div', { key: 'body', className: 'dshq-card-body' }, [
            h('div', { key: 'form', className: 'dshq-fields' }, fields),
            modelField,
          ]),
        ]);

        const toggleDefs = [
          { key: 'showComposer', title: '在输入框显示额度', desc: '匹配当前或上次使用的模型提供方，在输入框右侧显示摘要。' },
          { key: 'alertsEnabled', title: '启用额度预警提醒', desc: '进入预警区间时弹窗提醒；只提醒，不拦截，也不切换模型。' },
        ];
        const toggles = toggleDefs.map(function (f) {
          return h('label', { key: f.key, className: 'dshq-switch-row' }, [
            h('span', { key: 'copy', className: 'dshq-switch-copy' }, [
              h('span', { key: 'title', className: 'dshq-switch-title' }, f.title),
              h('span', { key: 'desc', className: 'dshq-switch-desc' }, f.desc),
            ]),
            h('span', { key: 'control', className: 'dshq-switch' }, [
              h('input', {
                key: 'input',
                'data-quota-field': f.key,
                type: 'checkbox',
                'aria-label': f.title,
                checked: form[f.key] === true,
                onChange: function (e) { updateField(f.key, e.target.checked === true) },
              }),
              h('span', { key: 'track', className: 'dshq-switch-track', 'aria-hidden': 'true' }),
            ]),
          ]);
        });
        const togglesCard = h('section', { key: 'toggles-card', className: 'dshq-card dshq-display-card' }, [
          h('div', { key: 'head', className: 'dshq-card-head' }, [
            h('div', { key: 'cluster', className: 'dshq-heading-cluster' }, [
              h('span', { key: 'index', className: 'dshq-index' }, '02'),
              h('div', { key: 'copy' }, [
                h('h3', { key: 'title', className: 'dshq-card-title' }, '显示与提醒'),
                h('p', { key: 'desc', className: 'dshq-card-desc' }, '控制会话面板里的额度显示方式与提醒开关。'),
              ]),
            ]),
          ]),
          h('div', { key: 'body', className: 'dshq-card-body' }, [
            h('label', { key: 'panel-mode', className: 'dshq-field dshq-select-field' }, [
              h('span', { key: 'label', className: 'dshq-field-label' }, '会话面板显示方式'),
              h('select', {
                key: 'select',
                className: 'dshq-select',
                'data-quota-field': 'sessionPanelMode',
                'aria-label': '会话面板显示方式',
                value: form.sessionPanelMode,
                onChange: function (e) { updateField('sessionPanelMode', e.target.value) },
              }, [
                h('option', { key: 'compact', value: 'compact' }, '简略 — 金额与剩余比例'),
                h('option', { key: 'detailed', value: 'detailed' }, '详细 — 进度、安全线与时间'),
                h('option', { key: 'hidden', value: 'hidden' }, '隐藏 — 不显示会话面板分区'),
              ]),
              h('span', { key: 'hint', className: 'dshq-field-hint' }, '在右侧会话面板中独立显示于共享任务下方。选择“隐藏”后，可随时回到此页重新开启。'),
            ]),
            h('div', { key: 'toggles', className: 'dshq-switch-list' }, toggles),
          ]),
        ]);

        const overridden = Array.isArray(env.overriddenKeys) ? env.overriddenKeys : [];
        const actions = h('div', { key: 'actions', className: 'dshq-form-footer dshq-action-row' }, [
          h('p', { key: 'copy', className: 'dshq-footer-copy' }, '保存后仅更新本机额度配置，不会改动模型或会话。'),
          h('button', { key: 'reload', className: 'dshq-button dshq-button-ghost', type: 'button', 'data-quota-action': 'reload', disabled: status.busy === true, onClick: function () { void reload() } }, '重新载入'),
          h('button', { key: 'reset', className: 'dshq-button dshq-button-secondary', type: 'button', 'data-quota-action': 'reset', disabled: status.busy === true || overridden.length === 0, onClick: function () { void resetAll() } }, '恢复默认'),
          h('button', { key: 'save', className: 'dshq-button dshq-button-primary', type: 'button', 'data-quota-action': 'save', disabled: status.busy === true, onClick: function () { void save() } }, '保存'),
        ]);

        const authRows = authSources.map(function (s) {
          const authorized = s.authorized === true;
          const digest = typeof s.bindingDigest === 'string' ? s.bindingDigest : '';
          return h('div', { key: s.id, className: 'dshq-auth-row dsh-quota-auth-row', 'data-quota-auth-row': s.id, 'data-quota-auth-status': authorized ? 'authorized' : 'unauthorized' }, [
            h('div', { key: 'main', className: 'dshq-auth-main' }, [
              h('div', { key: 'label', className: 'dshq-auth-title dsh-quota-auth-label' }, [
                h('span', { key: 'name' }, String(s.label || s.id)),
                h('span', { key: 'state', className: 'dshq-auth-pill' + (authorized ? ' is-authorized' : '') }, authorized ? '已授权' : '未授权'),
              ]),
              h('div', { key: 'digest', className: 'dshq-binding-digest dsh-quota-binding-digest', 'data-quota-binding-digest': digest || 'true' }, digest || '无可确认的声明摘要'),
            ]),
            authorized
              ? h('button', { key: 'revoke', className: 'dshq-button dshq-button-danger', type: 'button', 'data-quota-action': 'revoke', 'data-quota-source-id': s.id, disabled: authBusy === true, onClick: function () { void revokeSource(s.id) } }, '撤销授权')
              : h('button', { key: 'authorize', className: 'dshq-button dshq-button-secondary', type: 'button', 'data-quota-action': 'authorize', 'data-quota-source-id': s.id, disabled: authBusy === true || !BINDING_DIGEST_PATTERN.test(digest), onClick: function () { openAuthorize(s.id) } }, '授权'),
          ]);
        });
        const authChildren = [
          h('div', { key: 'rows', className: 'dshq-auth-list' }, authRows.length > 0 ? authRows : [
            h('div', { key: 'empty', className: 'dshq-empty-inline dsh-quota-auth-empty' }, snapshotTrusted ? '暂无数据源' : '当前没有可信的数据源状态'),
          ]),
        ];
        if (!activeConf && authStatus.notice) authChildren.push(h('div', { key: 'auth-notice', className: 'dshq-message dshq-message-success', role: 'status', 'data-quota-auth-notice': 'true' }, authStatus.notice));
        if (!activeConf && authStatus.error) authChildren.push(h('div', { key: 'auth-error', className: 'dshq-message dshq-message-error', role: 'alert', 'data-quota-auth-error': 'true' }, authStatus.error));
        const authCard = h('section', { key: 'auth', className: 'dshq-card dshq-auth-section dsh-quota-auth-section', 'data-quota-auth-section': 'true' }, [
          h('div', { key: 'head', className: 'dshq-card-head' }, [
            h('div', { key: 'cluster', className: 'dshq-heading-cluster' }, [
              h('span', { key: 'index', className: 'dshq-index' }, '03'),
              h('div', { key: 'copy' }, [
                h('h3', { key: 'title', className: 'dshq-card-title' }, '数据源授权'),
                h('p', { key: 'desc', className: 'dshq-card-desc' }, '授权前请核对声明摘要；确认只提交你打开确认时看到的摘要。'),
              ]),
            ]),
          ]),
          h('div', { key: 'body', className: 'dshq-card-body' }, authChildren),
        ]);
        children.push(configCard, togglesCard, actions, authCard);
      }
      if (status.error) children.push(h('div', { key: 'error', className: 'dshq-message dshq-message-error', role: 'alert', 'data-quota-error': 'true' }, status.error));
      if (status.notice) {
        const quiet = status.notice === '没有未保存的修改';
        children.push(h('div', { key: 'notice', className: 'dshq-message ' + (quiet ? 'dshq-message-info' : 'dshq-message-success'), role: 'status', 'data-quota-notice': 'true' }, status.notice));
      }
      if (status.refreshRequired) children.push(h('div', { key: 'refresh', className: 'dshq-message dshq-message-info', 'data-quota-refresh-required': 'true' }, '部分设置可能需要在界面刷新后生效。'));
      if (activeConf) {
        const dialogChildren = [
          h('div', { key: 'kicker', className: 'dshq-modal-kicker' }, '数据源授权'),
          h('h3', { key: 'title', className: 'dshq-modal-title' }, '确认授权 · ' + activeConf.label),
          h('div', { key: 'label', className: 'dshq-modal-source' }, '来源：' + activeConf.label + '（' + activeConf.sourceId + '）'),
          h('div', { key: 'digest', className: 'dshq-binding-digest dsh-quota-binding-digest', 'data-quota-auth-digest': activeConf.bindingDigest }, '绑定摘要：' + activeConf.bindingDigest),
          h('p', { key: 'explain', className: 'dshq-modal-copy' }, '确认后仅提交以上摘要。若数据源声明在确认期间发生变化，本次确认会被拒绝，不会自动改用新摘要。'),
        ];
        if (authStatus.error) dialogChildren.push(h('div', { key: 'error', className: 'dshq-message dshq-message-error', role: 'alert', 'data-quota-auth-error': 'true' }, authStatus.error));
        if (authStatus.notice) dialogChildren.push(h('div', { key: 'notice', className: 'dshq-message dshq-message-success', role: 'status', 'data-quota-auth-notice': 'true' }, authStatus.notice));
        const confirmDisabled = authBusy === true || authStatus.needsReconfirm === true || !BINDING_DIGEST_PATTERN.test(activeConf.bindingDigest);
        const dialogButtons = [];
        if (authStatus.needsReconfirm) {
          dialogButtons.push(h('button', { key: 'reconfirm', className: 'dshq-button dshq-button-secondary', type: 'button', 'data-quota-action': 'reconfirm-authorize', disabled: authBusy === true, onClick: function () { void rereadForAuth(activeConf) } }, '重新读取并核对新摘要'));
        }
        dialogButtons.push(h('button', { key: 'confirm', className: 'dshq-button dshq-button-primary', type: 'button', 'data-quota-action': 'confirm-authorize', disabled: confirmDisabled, onClick: function () { void confirmAuthorize(activeConf) } }, '确认授权'));
        dialogButtons.push(h('button', { key: 'cancel', className: 'dshq-button dshq-button-ghost', type: 'button', 'data-quota-action': 'cancel-authorize', disabled: authBusy === true, onClick: function () { closeAuthDialog() } }, '取消'));
        dialogChildren.push(h('div', { key: 'buttons', className: 'dshq-modal-actions' }, dialogButtons));
        children.push(h('div', { key: 'auth-dialog', role: 'dialog', 'aria-modal': 'true', className: 'dshq dshq-modal dshq-auth-dialog dsh-quota-auth-dialog', 'data-quota-auth-dialog': activeConf.sourceId }, dialogChildren));
      }
      children.push(h('div', { key: 'hint', className: 'dshq-footnote dsh-quota-hint' }, [
        h('span', { key: 'mark', className: 'dshq-footnote-mark', 'aria-hidden': 'true' }),
        '仅展示宿主返回的余额快照；不读取凭据，不参与模型请求。',
      ]));
      return h('div', { 'data-quota-settings': 'true', className: 'dshq dshq-settings dsh-quota-settings' }, children);
    }

    // ------------------------------------------------------------------ session panel view
    // The card lives in the session panel's own section slot. It starts compact, can expand to
    // the full card, and hides itself through the persisted host preference. Hooks run first.
    function panelUnavailableCopy(snap) {
      if (snap.online === false) {
        return { title: '当前处于离线状态', detail: '恢复网络连接后会重新读取额度；当前不会显示过期金额。' };
      }
      if (snap.health) return describeUnavailable(snap.health);
      if (snap.error) {
        return { title: '额度数据读取失败', detail: '暂时无法读取宿主返回的额度状态，会自动重试；当前不会显示过期金额。' };
      }
      const host = snap.state;
      const sources = host && Array.isArray(host.sources) ? host.sources : [];
      if (!host) {
        return { title: '正在同步额度数据', detail: '正在等待宿主返回额度状态，稍后会自动更新。' };
      }
      if (sources.length === 0) {
        return { title: '正在同步额度数据', detail: '额度服务已启动，正在同步数据源；完成后会自动显示额度信息。' };
      }
      if (sources.some(function (source) { return source && source.authorized !== true; })) {
        return { title: '等待数据源授权', detail: '在设置→本地插件→额度守护中确认数据源授权后，这里会显示额度信息。' };
      }
      if (sources.some(function (source) { return source && source.failure && source.failure.code === 'invalid-response'; })) {
        return { title: '额度数据暂不可用', detail: 'CodeMaker 今日费用可能仍在同步，暂时无法计算完整预算；恢复后会自动显示。' };
      }
      return { title: '额度数据暂不可用', detail: '正在等待额度数据更新，稍后会自动重试；当前不会显示不完整或过期的金额。' };
    }

    function QuotaSessionPanel() {
      const snap = useQuotaSnapshot();
      const controlPair = React.useState({ busy: false, error: '' });
      const control = controlPair[0];
      const setControl = controlPair[1];
      const host = snap.state;
      const rememberedMode = validPanelMode(snap.panelMode);
      // Before the first valid host projection there is no mode to anchor. Once a mode was
      // reported, unavailable data never removes the section (or resurrects a hidden one).
      if (!host && !rememberedMode) return null;
      const mode = host ? panelModeOf(host.display) : rememberedMode;
      if (mode === 'hidden') return null;
      const entries = validEntries(host, getNow());

      async function changePanelMode(nextMode) {
        const wanted = validPanelMode(nextMode);
        if (!wanted || control.busy) return;
        setControl({ busy: true, error: '' });
        try {
          const read = await fetch(SETTINGS_API + '?id=' + FEATURE_ID, { method: 'GET', cache: 'no-store' });
          const readJson = await read.json().catch(function () { return null; });
          const current = readJson && readJson.ok === true && readJson.value && readJson.value.id === FEATURE_ID && typeof readJson.value.revision === 'string'
            ? readJson.value : null;
          if (!read.ok || !current) throw new Error('read-failed');
          const write = await fetch(SETTINGS_API, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: FEATURE_ID, action: 'update', patch: { sessionPanelMode: wanted }, expectedRevision: current.revision }),
          });
          const written = await write.json().catch(function () { return null; });
          if (!write.ok || !written || written.ok !== true) throw new Error('write-failed');
          await pollState();
          setControl({ busy: false, error: '' });
        } catch (_) {
          // Never expose upstream error text and never optimistically change the displayed mode.
          setControl({ busy: false, error: '[panel-mode-failed] 显示方式保存失败，当前显示保持不变。' });
        }
      }

      const modeLabels = { compact: '简略', detailed: '详细', hidden: '隐藏' };
      const toolbar = h('div', { key: 'toolbar', className: 'dshq-panel-toolbar' }, [
        h('div', { key: 'segments', className: 'dshq-segmented', role: 'group', 'aria-label': '额度显示方式' }, PANEL_MODES.map(function (option) {
          const activeMode = option === mode;
          return h('button', {
            key: option,
            type: 'button',
            className: 'dshq-segment' + (activeMode ? ' is-active' : ''),
            'data-quota-action': 'panel-mode',
            'data-quota-mode': option,
            'aria-pressed': activeMode,
            disabled: control.busy === true,
            onClick: function () { void changePanelMode(option); },
          }, modeLabels[option]);
        })),
      ]);

      const rows = entries.map(function (entry) {
        const s = entry.source;
        const b = entry.budget;
        const label = String(s.label || s.id);
        const ratio = formatRatio(b);
        if (mode === 'compact') {
          return h('div', {
            key: s.id,
            className: 'dshq-panel-source dshq-panel-source-compact dshq-tone-' + b.level,
            'data-quota-panel-source': s.id,
            'data-quota-level': b.level,
          }, [
            h('span', { key: 'label', className: 'dshq-mini-label', title: label }, label),
            h('span', { key: 'figure', className: 'dshq-panel-figure' }, [
              h('span', { key: 'caption', className: 'dshq-panel-caption' }, '可自由支配'),
              h('strong', { key: 'free', className: 'dshq-panel-free', 'data-quota-panel-free': s.id }, formatMoney(b.freeCents, b.currency)),
            ]),
            h('span', { key: 'ratio', className: 'dshq-panel-ratio', 'data-quota-panel-ratio': s.id }, '剩余 ' + ratio),
          ]);
        }
        const numericRatio = ratioNumber(b);
        return h('div', {
          key: s.id,
          className: 'dshq-panel-source dshq-panel-source-detailed dshq-tone-' + b.level,
          'data-quota-panel-source': s.id,
          'data-quota-source-row': s.id,
          'data-quota-level': b.level,
        }, [
          h('div', { key: 'top', className: 'dshq-mini-top' }, [
            h('span', { key: 'label', className: 'dshq-mini-label dsh-quota-source-label', title: label }, label),
            h('span', { key: 'status', className: 'dshq-mini-status dsh-quota-status dsh-quota-level-' + b.level }, statusLine(b)),
          ]),
          h('div', {
            key: 'meter',
            className: 'dshq-meter',
            role: 'progressbar',
            'aria-label': label + ' 有效预算进度',
            'aria-valuemin': 0,
            'aria-valuemax': 100,
            'aria-valuenow': numericRatio === null ? undefined : numericRatio,
            'aria-valuetext': ratio,
          }, [
            h('span', { key: 'fill', className: 'dshq-meter-fill', style: { width: ratio === '—' ? '0%' : ratio } }),
          ]),
          h('div', { key: 'meta', className: 'dshq-mini-meta' }, [
            h('span', { key: 'ratio' }, '剩余比例 ' + ratio),
            h('span', { key: 'safety' }, '安全线 ' + formatMoney(b.safetyLineCents, b.currency)),
            b.level === 'red' ? h('span', { key: 'free' }, '可自由支配 ' + formatMoney(b.freeCents, b.currency)) : null,
          ]),
          h('div', { key: 'times', className: 'dshq-mini-times' }, [
            h('span', { key: 'bill' }, '账单时间 ' + formatClock(b.snapshotAsOf)),
            h('span', { key: 'query' }, '查询时间 ' + formatClock(b.computedAt)),
          ]),
        ]);
      });

      const children = [toolbar];
      if (entries.length === 0) {
        const copy = panelUnavailableCopy(snap);
        children.push(h('div', { key: 'unavailable', className: 'dshq-panel-unavailable', 'data-quota-panel-unavailable': 'true', role: 'status' }, [
          h('strong', { key: 'title', className: 'dshq-panel-unavailable-title' }, copy.title),
          h('span', { key: 'detail', className: 'dshq-panel-unavailable-detail' }, copy.detail),
        ]));
      } else {
        children.push(h('div', { key: 'rows', className: 'dshq-panel-rows' }, rows));
      }
      if (mode === 'detailed') {
        children.push(h('button', {
          key: 'refresh', type: 'button', className: 'dshq-refresh dsh-quota-refresh',
          'data-quota-action': 'refresh-quota', disabled: control.busy === true,
          onClick: function () { void refreshNow('manual'); },
        }, '刷新额度'));
      }
      if (control.error) children.push(h('div', { key: 'error', className: 'dshq-panel-error', role: 'alert', 'data-quota-panel-error': 'true' }, control.error));
      return h('div', {
        className: 'dshq dshq-session-panel dsh-quota-session-panel',
        'data-quota-card': 'session-panel',
        'data-quota-panel-mode': mode,
      }, children);
    }

    // ------------------------------------------------------------------ composer view
    function QuotaComposer(props) {
      const snap = useQuotaSnapshot();
      // Hooks stay unconditional: always call the projection hook before any early return.
      let selection = null;
      if (props && typeof props.useProjection === 'function') {
        try { selection = props.useProjection('modelSelection') } catch (_) { selection = null }
      }
      const host = snap.state;
      if (!host || !host.display || host.display.composer === false) return null;
      if (!selection || typeof selection !== 'object') return null;
      const next = selection.next && typeof selection.next === 'object' ? selection.next : null;
      const last = selection.lastUsed && typeof selection.lastUsed === 'object' ? selection.lastUsed : null;
      const provider = next && typeof next.provider === 'string' && next.provider ? next.provider : (last && typeof last.provider === 'string' && last.provider ? last.provider : null);
      if (!provider) return null;
      const source = Array.isArray(host.sources) ? host.sources.find(function (s) { return s && s.id === provider }) : null;
      if (!source) return null;
      const budget = validateBudget(host, source, getNow());
      if (!budget) return null;
      const label = String(source.label || source.id);
      const ratio = formatRatio(budget);
      return h('div', { className: 'dshq dshq-composer dsh-quota-composer dshq-tone-' + budget.level, 'data-quota-card': 'composer', 'data-quota-level': budget.level, title: label + ' · ' + statusLine(budget) + ' · 安全线 ' + formatMoney(budget.safetyLineCents, budget.currency) + ' · 剩余比例 ' + ratio }, [
        h('span', { key: 'dot', className: 'dshq-composer-dot', 'aria-hidden': 'true' }),
        h('span', { key: 'copy', className: 'dshq-composer-copy' }, [
          h('span', { key: 'top', className: 'dshq-composer-top' }, [
            h('span', { key: 'label', className: 'dshq-composer-label' }, label),
            h('span', { key: 'status', className: 'dshq-composer-status dsh-quota-level-' + budget.level }, statusLine(budget)),
          ]),
          h('span', { key: 'detail', className: 'dshq-composer-detail' }, [
            h('span', { key: 'ratio' }, '剩余比例 ' + ratio),
            h('span', { key: 'safety' }, '安全线 ' + formatMoney(budget.safetyLineCents, budget.currency)),
          ]),
        ]),
      ]);
    }

    // ------------------------------------------------------------------ alert overlay
    function QuotaAlertOverlay() {
      const snap = useQuotaSnapshot();
      const host = snap.state;
      if (!host || state.alertsEnabled === false || host.alertsEnabled === false) return null;
      if (!Array.isArray(snap.alerts) || snap.alerts.length === 0) return null;
      // Revalidate at render time: a popup whose source or snapshot became stale must disappear.
      const visible = snap.alerts.filter(function (alert) {
        return alert && alert.today === host.today && validAlert(alert, host.today, host);
      });
      if (visible.length === 0) return null;
      const dialogs = [];
      visible.forEach(function (alert) {
        const source = Array.isArray(host.sources) ? host.sources.find(function (s) { return s && s.id === alert.sourceId }) : null;
        const b = source && source.budget ? source.budget : null;
        if (!b) return;
        const currency = b.currency || alert.currency || 'CNY';
        const label = String(source.label || alert.label || alert.sourceId);
        // Render the current budget, never the amounts carried by a possibly stale claim response.
        // validAlert above has already proven these match the alert for the current snapshot.
        const parts = [
          h('div', { key: 'head', className: 'dshq-alert-head' }, [
            h('span', { key: 'mark', className: 'dshq-alert-mark', 'aria-hidden': 'true' }, '!'),
            h('div', { key: 'heading', className: 'dshq-alert-heading' }, [
              h('h3', { key: 'title', className: 'dshq-alert-title' }, '额度预警 · ' + label),
              h('div', { key: 'label', className: 'dshq-alert-source' }, '来源：' + label),
            ]),
          ]),
          h('div', { key: 'metrics', className: 'dshq-alert-metrics' }, [
            h('div', { key: 'gap', className: 'dshq-alert-metric is-error' }, [
              h('span', { key: 'label', className: 'dshq-alert-metric-label' }, '缺口：'),
              h('strong', { key: 'value', className: 'dshq-alert-metric-value' }, formatMoney(Math.abs(b.gapCents), currency)),
            ]),
            h('div', { key: 'free', className: 'dshq-alert-metric' }, [
              h('span', { key: 'label', className: 'dshq-alert-metric-label' }, '可自由支配：'),
              h('strong', { key: 'value', className: 'dshq-alert-metric-value' }, formatMoney(b.freeCents, currency)),
            ]),
          ]),
        ];
        if (b) {
          parts.push(h('div', { key: 'details', className: 'dshq-alert-details' }, [
            h('div', { key: 'safety' }, [h('span', { key: 'k' }, '安全线：'), h('strong', { key: 'v' }, formatMoney(b.safetyLineCents, b.currency))]),
            h('div', { key: 'budget' }, [h('span', { key: 'k' }, '月预算：'), h('strong', { key: 'v' }, formatMoney(b.monthlyBudgetCents, b.currency))]),
            h('div', { key: 'floor' }, [h('span', { key: 'k' }, '当日保底：'), h('strong', { key: 'v' }, formatMoney(b.dailyFloorCents, b.currency))]),
          ]));
        }
        parts.push(h('p', { key: 'explain', className: 'dshq-alert-explain dsh-quota-explain' }, '仅作提醒：不会拦截消息发送、暂停任务或更改所选模型。'));
        parts.push(h('button', { key: 'dismiss', type: 'button', className: 'dshq-button dshq-button-primary dshq-alert-dismiss', 'data-quota-action': 'dismiss-alert', onClick: function () { dismissAlert(alert) } }, '关闭提醒'));
        dialogs.push(h('div', { key: alertKey(alert), role: 'dialog', 'aria-modal': 'true', className: 'dshq dshq-alert-dialog dshq-tone-red dsh-quota-alert-dialog' }, parts));
      });
      return h('div', { className: 'dshq dshq-overlay dsh-quota-overlay', 'data-quota-card': 'alert-overlay' }, dialogs);
    }

    // ------------------------------------------------------------------ plugin entry
    function apply(ctx) {
      if (!ctx || !ctx.slots || typeof ctx.slots.register !== 'function') return;
      function mountSlot(meta, Component) {
        if (typeof ctx.slots.inject === 'function') {
          return ctx.slots.inject(meta.name, function () { return ctx.slots.register(meta, Component) });
        }
        return ctx.slots.register(meta, Component);
      }
      mountSlot({ name: 'settings.localPlugins.tab', id: 'ai-quota-guard', order: 36, label: function () { return '额度守护' } }, QuotaSettingsSection);
      mountSlot({ name: 'conversation.session.panel.section', id: 'ai-quota-guard', order: 400, label: function () { return '额度守护' } }, QuotaSessionPanel);
      mountSlot({ name: 'conversation.input.right', id: 'ai-quota-guard', order: 30 }, QuotaComposer);
      mountSlot({ name: 'shell.overlay', id: 'ai-quota-guard-alert', order: 110 }, QuotaAlertOverlay);
      if (typeof ctx.effect === 'function') ctx.effect(function () { return startMonitor() });
      else startMonitor();
    }

    if (typeof window !== 'undefined' && window.__DSH_TEST__) {
      window.__quotaGuardClientTest = {
        reset: reset,
        setNow: setNow,
        getSnapshot: getSnapshot,
        pollState: pollState,
        claimAlerts: function () { return doClaim(state.generation) },
        doClaim: doClaim,
        refreshNow: refreshNow,
        dismissAlert: dismissAlert,
        startMonitor: startMonitor,
        stopMonitor: stopMonitor,
        subscribe: subscribe,
        yuanToCents: yuanToCents,
        formatMoney: formatMoney,
        validateBudget: validateBudget,
        validEntries: validEntries,
        parseModelsText: parseModelsText,
        settingsNs: SETTINGS_NS,
        api: API,
        settingsApi: SETTINGS_API,
      };
    }

    return { apply: apply, inject: ['slots'] };
  },
});
