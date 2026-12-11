/* SnapPart 3D AI provider adapter. Copyright 2026 CM Polvado. Apache-2.0. */
(function (root) {
  'use strict';

  const PRESETS = [
    { id: 'ollama', label: 'Ollama (local)', kind: 'ollama', baseUrl: 'http://localhost:11434', needsKey: false, hint: 'Ollama on this computer. No API key.' },
    { id: 'ollama-remote', label: 'Ollama on another computer', kind: 'ollama', baseUrl: '', needsKey: false, hint: 'A custom Ollama URL, for example http://100.66.193.22:11434.' },
    { id: 'openai', label: 'OpenAI', kind: 'openai', baseUrl: 'https://api.openai.com/v1', needsKey: true, hint: 'Uses the OpenAI chat completions API.' },
    { id: 'gemini', label: 'Google Gemini', kind: 'openai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', needsKey: true, hint: 'Gemini OpenAI-compatible endpoint. The free tier works with a Google AI Studio key.' },
    { id: 'openrouter', label: 'OpenRouter', kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1', needsKey: true, hint: 'OpenRouter includes free models. Fetch models, or type an id that ends in :free.' },
    { id: 'groq', label: 'Groq', kind: 'openai', baseUrl: 'https://api.groq.com/openai/v1', needsKey: true, hint: 'Groq OpenAI-compatible API.' },
    { id: 'lmstudio', label: 'LM Studio', kind: 'openai', baseUrl: 'http://localhost:1234/v1', needsKey: false, hint: 'LM Studio local server. No key unless you set one.' },
    { id: 'custom', label: 'Custom OpenAI-compatible', kind: 'openai', baseUrl: '', needsKey: true, hint: 'Any server that speaks /chat/completions. Enter its base URL and key.' },
    { id: 'anthropic', label: 'Anthropic', kind: 'anthropic', baseUrl: 'https://api.anthropic.com', needsKey: true, hint: 'Anthropic Messages API. A browser session sends the direct-browser-access header.' },
  ];

  function presetById(id) {
    return PRESETS.find((item) => item.id === id) || PRESETS[0];
  }

  function joinUrl(base, path) {
    const left = String(base || '').replace(/\/+$/, '');
    const right = path.charAt(0) === '/' ? path : '/' + path;
    return left + right;
  }

  function normalizeBase(preset, baseUrl) {
    let value = String(baseUrl || '').trim();
    if (!value) value = preset && preset.baseUrl ? preset.baseUrl : '';
    value = value.replace(/\/+$/, '');
    if (preset && preset.kind === 'ollama') value = value.replace(/\/v1$/i, '');
    return value;
  }

  function parseOps(text) {
    if (!text) return null;
    let raw = String(text).trim();
    raw = raw.replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
    try { return JSON.parse(raw); } catch (err) { /* keep looking */ }
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try { return JSON.parse(raw.slice(start, end + 1)); } catch (err) { return null; }
    }
    return null;
  }

  function scrub(detail, secret) {
    let text = String(detail || '').replace(/\s+/g, ' ').trim();
    if (secret && secret.length > 4) text = text.split(secret).join('[key]');
    if (text.length > 180) text = text.slice(0, 180) + '…';
    return text;
  }

  function errorDetail(body, secret) {
    if (!body) return '';
    try {
      const data = JSON.parse(body);
      const msg = (data.error && (data.error.message || data.error)) || data.message || '';
      if (typeof msg === 'string') return scrub(msg, secret);
    } catch (err) { /* not json */ }
    if (/<html/i.test(body)) return '';
    return scrub(body, secret);
  }

  function explain(res, label, baseUrl, kind, desktop, secret) {
    if (res.error === 'timeout') {
      return 'The request to ' + label + ' timed out. Check the URL and try again.';
    }
    if (!res.status) {
      const detail = res.error ? String(res.error) : '';
      let msg = "Couldn't reach " + label + (baseUrl ? ' at ' + baseUrl : '') + '.';
      if (detail) msg += ' ' + detail;
      else if (kind === 'ollama') msg += ' Start Ollama, or check that the URL is correct.';
      if (!desktop) msg += ' In a browser, this provider may block cross-origin calls. The desktop app sends the request itself.';
      return msg;
    }
    if (res.status === 401 || res.status === 403) {
      return 'The API key was rejected by ' + label + '. Check the key and try again.';
    }
    if (res.status === 404) {
      return label + ' could not find that URL or model. Check the base URL and model name.';
    }
    const detail = errorDetail(res.text, secret);
    return label + ' returned HTTP ' + res.status + (detail ? ': ' + detail : '.');
  }

  function authHeaders(kind, apiKey, desktop) {
    const headers = { 'Content-Type': 'application/json' };
    if (kind === 'anthropic') {
      if (apiKey) headers['x-api-key'] = apiKey;
      headers['anthropic-version'] = '2023-06-01';
      headers['anthropic-dangerous-direct-browser-access'] = 'true';
      return headers;
    }
    if (apiKey) headers.Authorization = 'Bearer ' + apiKey;
    return headers;
  }

  async function listModels(opts) {
    const preset = opts.preset;
    const base = normalizeBase(preset, opts.baseUrl);
    const key = preset.needsKey ? opts.apiKey : (opts.apiKey || '');
    const headers = authHeaders(preset.kind, preset.kind === 'ollama' ? '' : key, opts.desktop);
    delete headers['Content-Type'];
    let url;
    if (preset.kind === 'ollama') url = joinUrl(base, '/api/tags');
    else if (preset.kind === 'anthropic') url = joinUrl(base, '/v1/models');
    else url = joinUrl(base, '/models');
    const res = await opts.http(url, { method: 'GET', headers, timeoutMs: opts.timeoutMs || 12000 });
    if (!res.ok) {
      return { ok: false, message: explain(res, preset.label, base, preset.kind, opts.desktop, opts.apiKey), models: [] };
    }
    let data;
    try { data = JSON.parse(res.text || '{}'); } catch (err) {
      return { ok: false, message: preset.label + ' model list was not valid JSON.', models: [] };
    }
    let models = [];
    if (preset.kind === 'ollama') models = (data.models || []).map((item) => item.name).filter(Boolean);
    else models = (data.data || []).map((item) => item.id || item.name).filter(Boolean);
    return { ok: true, message: models.length ? 'Found ' + models.length + ' model' + (models.length === 1 ? '' : 's') + '.' : 'Connected, but no models were listed.', models };
  }

  function openaiBody(model, system, prompt, image, jsonMode) {
    const user = image
      ? [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: 'data:' + image.mediaType + ';base64,' + image.base64 } },
        ]
      : prompt;
    const body = {
      model,
      temperature: 0,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    };
    if (jsonMode) body.response_format = { type: 'json_object' };
    return body;
  }

  function anthropicBody(model, system, prompt, image) {
    const content = image
      ? [
          { type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.base64 } },
          { type: 'text', text: prompt },
        ]
      : prompt;
    return {
      model,
      max_tokens: 1024,
      system,
      messages: [{ role: 'user', content }],
    };
  }

  function ollamaBody(model, system, prompt, image) {
    const user = image ? prompt + '\n[image attached]' : prompt;
    const body = {
      model,
      stream: false,
      format: 'json',
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    };
    if (image) body.messages[1].images = [image.base64];
    return body;
  }

  function readContent(kind, data) {
    if (!data) return '';
    if (kind === 'ollama') return (data.message && data.message.content) || data.response || '';
    if (kind === 'anthropic') {
      const blocks = data.content || [];
      return blocks.map((block) => block.text || '').join('\n');
    }
    const choice = data.choices && data.choices[0];
    if (!choice) return '';
    const message = choice.message || {};
    if (typeof message.content === 'string') return message.content;
    if (Array.isArray(message.content)) {
      return message.content.map((part) => part.text || '').join('\n');
    }
    return '';
  }

  async function postJSON(opts, url, body) {
    return opts.http(url, {
      method: 'POST',
      headers: authHeaders(opts.preset.kind, opts.apiKey, opts.desktop),
      body: JSON.stringify(body),
      timeoutMs: opts.timeoutMs || 60000,
    });
  }

  async function complete(opts) {
    const preset = opts.preset;
    const base = normalizeBase(preset, opts.baseUrl);
    if (!base) return { ok: false, message: 'Enter a base URL for ' + preset.label + '.' };
    if (preset.needsKey && !opts.apiKey) return { ok: false, message: preset.label + ' needs an API key.' };
    if (!opts.model) return { ok: false, message: 'Enter a model name, or use Fetch models.' };

    const userPrompt = opts.prompt;
    let res;
    let data;
    if (preset.kind === 'ollama') {
      const chatOpts = Object.assign({}, opts, { apiKey: '' });
      res = await postJSON(chatOpts, joinUrl(base, '/api/chat'), ollamaBody(opts.model, opts.system, userPrompt, opts.image));
    } else if (preset.kind === 'anthropic') {
      res = await postJSON(opts, joinUrl(base, '/v1/messages'), anthropicBody(opts.model, opts.system, userPrompt, opts.image));
    } else {
      res = await postJSON(opts, joinUrl(base, '/chat/completions'), openaiBody(opts.model, opts.system, userPrompt, opts.image, true));
      if (!res.ok && res.status === 400) {
        res = await postJSON(opts, joinUrl(base, '/chat/completions'), openaiBody(opts.model, opts.system, userPrompt, opts.image, false));
      }
    }

    if (!res.ok && opts.image && !opts.imageRetried) {
      const detail = (res.text || '') + (res.error || '');
      if (res.status === 400 || res.status === 415 || /image|vision|multimodal|unsupported/i.test(detail)) {
        const retry = await complete(Object.assign({}, opts, { image: null, imageRetried: true }));
        if (retry.ok) {
          retry.note = 'This model did not accept the image, so only the text was sent.';
        }
        return retry;
      }
    }

    if (!res.ok) {
      return { ok: false, message: explain(res, preset.label, base, preset.kind, opts.desktop, opts.apiKey) };
    }
    try { data = JSON.parse(res.text || '{}'); } catch (err) {
      return { ok: false, message: preset.label + ' returned a response that was not JSON.' };
    }
    const text = readContent(preset.kind, data);
    const ops = parseOps(text);
    if (!ops || typeof ops !== 'object') {
      return { ok: false, message: 'The model reply was not usable JSON, so SnapPart used the built-in editor.' };
    }
    return { ok: true, ops, summary: typeof ops.summary === 'string' ? ops.summary : '' };
  }

  root.SnapPartAI = {
    PRESETS,
    presetById,
    normalizeBase,
    listModels,
    complete,
    explain,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
